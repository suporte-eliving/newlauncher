package com.newlauncher.tv.shield

import android.app.ActivityManager
import android.content.Context
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.player.IspBlockProbeSnapshot
import com.newlauncher.smartvpn.policy.ProtectedAppsPolicy
import com.newlauncher.tv.accessibility.NewLauncherAccessibilityService
import com.newlauncher.tv.system.NewLauncherAppRuntime
import org.json.JSONObject
import java.util.Locale

enum class AutoRepairOutcomeType {
    OPTIMIZED_OK,
    ISP_BLOCK_TURBO_ENABLED,
    ISP_BLOCK_NEEDS_CONSENT,
    NO_INTERNET,
    TV_APP_MISSING
}

data class AutoRepairStepResult(
    val stepKey: String,
    val label: String,
    val ok: Boolean,
    val detail: String
) {
    fun toJson(): JSONObject {
        return JSONObject()
            .put("step", stepKey)
            .put("label", label)
            .put("ok", ok)
            .put("detail", detail)
    }
}

data class AutoRepairReport(
    val outcome: AutoRepairOutcomeType,
    val headline: String,
    val detailMessage: String,
    val resolved: Boolean,
    val steps: List<AutoRepairStepResult>,
    val tvPackage: String,
    val vpnActivated: Boolean = false,
    val needsVpnConsent: Boolean = false,
    val ispBlockedDetected: Boolean = false
)

/**
 * Gateway de operações do sistema para o [TvAutoRepairEngine], 100% mockável em JVM pura.
 *
 * REGRA P0 INVIOLÁVEL:
 * - Expõe SOMENTE limpeza de cache ([clearTvAppCacheOnlyViaAccessibility]) ou encerramento
 *   de processo background ([restartTvAppBackgroundProcess]) — JAMAIS limpeza de dados/login!
 * - Toda ativação de VPN passa pela catraca [ProtectedAppsPolicy.isProtected] e pelos 8 Guardiões.
 */
interface TvAutoRepairGateway {
    fun quickBoostRam(): Int
    fun clearExpiredApksMb(): Double
    fun resolveTvAppPackage(): String
    fun isPackageInstalled(packageName: String): Boolean
    fun getTvAppCacheMb(packageName: String): Double?
    fun getRecentTvCrashCount24h(): Int
    fun isAccessibilityEnabled(): Boolean
    fun clearTvAppCacheOnlyViaAccessibility(packageName: String): Pair<Boolean, String>
    fun restartTvAppBackgroundProcess(packageName: String)
    fun hasPhysicalInternet(): Boolean
    fun runIspBlockProbe(packageName: String): IspBlockProbeSnapshot?
    fun ensureVpnPolicySynced(packageName: String)
    fun activateSelectiveVpn(packageName: String, triggerHint: String): SmartConnectionState
    fun lastVpnReasonCode(): String
}

class AndroidTvAutoRepairGateway(
    context: Context,
    private val runtime: NewLauncherAppRuntime
) : TvAutoRepairGateway {

    private val appContext = context.applicationContext

    override fun quickBoostRam(): Int {
        return runCatching { runtime.cleanerEngine.quickBoostRamForTv(activeTvPackage = null) }.getOrDefault(0)
    }

    override fun clearExpiredApksMb(): Double {
        return runCatching { runtime.cleanerEngine.clearExpiredDownloadedApksMb() }.getOrDefault(0.0)
    }

    override fun resolveTvAppPackage(): String {
        return runtime.resolveEffectiveTvPackageForRepair()
    }

    override fun isPackageInstalled(packageName: String): Boolean {
        return packageName.isNotBlank() && runCatching { runtime.appsRepo.isPackageInstalled(packageName) }.getOrDefault(false)
    }

    override fun getTvAppCacheMb(packageName: String): Double? {
        if (packageName.isBlank()) return null
        val cached = runtime.storageCollector.getLastCachedTopApps()
            .firstOrNull { it.packageName.equals(packageName, ignoreCase = true) }
        if (cached?.cacheMb != null) return cached.cacheMb
        val fresh = runCatching {
            runtime.storageCollector.collectTopApps(
                tvAppPackage = packageName,
                cleanerPolicy = runtime.cleanerEngine.getCurrentPolicy(),
                maxItems = 15,
                budgetMs = 1_200L,
                nowMs = runtime.syncedClock.nowEpochMs()
            )
        }.getOrDefault(emptyList())
        return fresh.firstOrNull { it.packageName.equals(packageName, ignoreCase = true) }?.cacheMb
    }

    override fun getRecentTvCrashCount24h(): Int {
        return runCatching {
            runtime.selfHealWatchdog.crashRestartsLast24h(runtime.syncedClock.nowEpochMs())
        }.getOrDefault(0)
    }

    override fun isAccessibilityEnabled(): Boolean {
        return runCatching {
            NewLauncherAccessibilityService.isAccessibilityServiceEnabled(appContext)
        }.getOrDefault(false)
    }

    override fun clearTvAppCacheOnlyViaAccessibility(packageName: String): Pair<Boolean, String> {
        return runtime.triggerClearTvAppCacheOnly(
            packageName = packageName,
            relaunchAfter = false,
            reason = "AUTO_REPAIR_SOS"
        )
    }

    override fun restartTvAppBackgroundProcess(packageName: String) {
        runCatching {
            val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            am?.killBackgroundProcesses(packageName)
        }
    }

    override fun hasPhysicalInternet(): Boolean {
        return runCatching { runtime.directHttp.inspectPhysicalNetwork().hasInternet }.getOrDefault(false)
    }

    override fun runIspBlockProbe(packageName: String): IspBlockProbeSnapshot? {
        return runCatching { runtime.engine.runIspBlockProbeForPackage(packageName) }.getOrNull()
    }

    override fun ensureVpnPolicySynced(packageName: String) {
        runCatching { runtime.ensureVpnPolicySyncedForPackage(packageName) }
    }

    override fun activateSelectiveVpn(packageName: String, triggerHint: String): SmartConnectionState {
        return runtime.engine.activateSelectiveVpnManually(packageName, triggerHint)
    }

    override fun lastVpnReasonCode(): String {
        return runtime.engine.snapshotFlow.value.lastReasonCode
    }
}

/**
 * Motor determinístico de Auto-Conserto 5s ("Preciso de Ajuda" / SOS — NewLauncher v5.1.0).
 *
 * Executa 3 etapas sequenciais seguras:
 * 1. `RAM_AND_APKS`: libera memória RAM ociosa e apaga APKs vencidos;
 * 2. `TV_APP_CACHE`: limpa **SOMENTE cache** do app de TV se alto (>= 80 MB) ou após crash recente
 *    (JAMAIS apaga dados ou login do cliente!);
 * 3. `NETWORK_AND_ISP_PROBE` (+ `SMART_VPN_ACTIVATION` se bloqueio ISP detectado em app autorizado):
 *    verifica internet física, testa bloqueio DNS/DoH da operadora e aciona Smart VPN seletiva
 *    respeitando rigorosamente `STRICT_POSITIVE_ALLOWLIST_ONLY` (127 apps + 8 prefixos protegidos P0).
 */
class TvAutoRepairEngine(
    private val gateway: TvAutoRepairGateway
) {

    fun runAutoRepair(
        stepDelayMs: Long = DEFAULT_STEP_DELAY_MS,
        onStepProgress: ((stepIndex: Int, totalSteps: Int, label: String, completedStep: AutoRepairStepResult?) -> Unit)? = null
    ): AutoRepairReport {
        val steps = ArrayList<AutoRepairStepResult>(4)

        // =====================================================================
        // ETAPA 1: Liberar RAM ociosa e APKs vencidos
        // =====================================================================
        onStepProgress?.invoke(1, TOTAL_UI_STEPS, "Liberando memória e arquivos antigos...", null)
        val killedProcs = runCatching { gateway.quickBoostRam() }.getOrDefault(0).coerceAtLeast(0)
        val freedApkMb = runCatching { gateway.clearExpiredApksMb() }.getOrDefault(0.0).coerceAtLeast(0.0)
        sleepSafely(stepDelayMs)

        val step1Detail = when {
            freedApkMb >= 1.0 && killedProcs > 0 ->
                String.format(
                    Locale("pt", "BR"),
                    "%d processo(s) encerrado(s) e %.1f MB de instaladores antigos liberados.",
                    killedProcs,
                    freedApkMb
                )
            freedApkMb >= 1.0 ->
                String.format(Locale("pt", "BR"), "%.1f MB de arquivos antigos liberados.", freedApkMb)
            killedProcs > 0 ->
                "$killedProcs processo(s) ocioso(s) encerrado(s) para liberar memória."
            else ->
                "Memória verificada e arquivos temporários em ordem."
        }
        val step1 = AutoRepairStepResult(
            stepKey = STEP_RAM_AND_APKS,
            label = "Memória e arquivos temporários",
            ok = true,
            detail = step1Detail
        )
        steps.add(step1)
        onStepProgress?.invoke(1, TOTAL_UI_STEPS, step1.label, step1)

        // =====================================================================
        // ETAPA 2: App de TV & Cache-Only (P0: JAMAIS limpa dados/login!)
        // =====================================================================
        onStepProgress?.invoke(2, TOTAL_UI_STEPS, "Verificando aplicativo de TV e cache...", null)
        val tvPkg = runCatching { gateway.resolveTvAppPackage().trim() }.getOrDefault("")
        val tvInstalled = tvPkg.isNotEmpty() && runCatching { gateway.isPackageInstalled(tvPkg) }.getOrDefault(false)

        val step2 = if (!tvInstalled) {
            AutoRepairStepResult(
                stepKey = STEP_TV_APP_CACHE,
                label = "Aplicativo de TV e cache",
                ok = false,
                detail = "Aplicativo de TV não está instalado neste aparelho."
            )
        } else {
            val cacheMb = runCatching { gateway.getTvAppCacheMb(tvPkg) }.getOrNull()
            val crashes24h = runCatching { gateway.getRecentTvCrashCount24h() }.getOrDefault(0)
            val needsCacheHeal = (cacheMb != null && cacheMb >= HIGH_CACHE_THRESHOLD_MB) || crashes24h > 0
            if (needsCacheHeal) {
                val accEnabled = runCatching { gateway.isAccessibilityEnabled() }.getOrDefault(false)
                if (accEnabled) {
                    val (clearedOk, clearMsg) = runCatching {
                        gateway.clearTvAppCacheOnlyViaAccessibility(tvPkg)
                    }.getOrDefault(false to "Não foi possível limpar o cache automaticamente.")
                    AutoRepairStepResult(
                        stepKey = STEP_TV_APP_CACHE,
                        label = "Limpeza de cache do app de TV",
                        ok = clearedOk,
                        detail = if (clearedOk) {
                            "Cache limpo preservando seu login e favoritos."
                        } else {
                            clearMsg
                        }
                    )
                } else {
                    runCatching { gateway.restartTvAppBackgroundProcess(tvPkg) }
                    AutoRepairStepResult(
                        stepKey = STEP_TV_APP_CACHE,
                        label = "Reinício seguro do app de TV",
                        ok = true,
                        detail = "Aplicativo reiniciado em segundo plano com login 100% preservado."
                    )
                }
            } else {
                AutoRepairStepResult(
                    stepKey = STEP_TV_APP_CACHE,
                    label = "Aplicativo de TV e cache",
                    ok = true,
                    detail = "Aplicativo instalado, cache saudável e login preservado."
                )
            }
        }
        sleepSafely(stepDelayMs)
        steps.add(step2)
        onStepProgress?.invoke(2, TOTAL_UI_STEPS, step2.label, step2)

        // =====================================================================
        // ETAPA 3: Rede física + Sonda de Bloqueio ISP (DNS vs DoH) + Smart VPN
        // =====================================================================
        onStepProgress?.invoke(3, TOTAL_UI_STEPS, "Testando internet e bloqueio da operadora...", null)
        val hasInternet = runCatching { gateway.hasPhysicalInternet() }.getOrDefault(false)
        sleepSafely(stepDelayMs)

        if (!hasInternet) {
            val step3 = AutoRepairStepResult(
                stepKey = STEP_NETWORK_AND_ISP_PROBE,
                label = "Conexão com a internet",
                ok = false,
                detail = "Sem internet detectada no Wi-Fi ou cabo de rede."
            )
            steps.add(step3)
            onStepProgress?.invoke(3, TOTAL_UI_STEPS, step3.label, step3)
            return AutoRepairReport(
                outcome = AutoRepairOutcomeType.NO_INTERNET,
                headline = "Sua TV está sem internet",
                detailMessage = "Verifique o cabo de rede ou conecte no Wi-Fi e tente novamente.",
                resolved = false,
                steps = steps,
                tvPackage = tvPkg
            )
        }

        val probe = runCatching { gateway.runIspBlockProbe(tvPkg) }.getOrNull()
        val ispBlocked = probe != null && (probe.dnsHijackSuspected || (probe.controlPlaneOk && !probe.directTvOk))
        val step3 = AutoRepairStepResult(
            stepKey = STEP_NETWORK_AND_ISP_PROBE,
            label = "Teste de internet e operadora",
            ok = !ispBlocked,
            detail = if (ispBlocked) {
                "Bloqueio ou instabilidade da operadora detectado (${probe?.evidenceCode ?: "ISP_BLOCK"})."
            } else {
                "Internet ativa e rota direta funcionando normalmente."
            }
        )
        steps.add(step3)
        onStepProgress?.invoke(3, TOTAL_UI_STEPS, step3.label, step3)

        if (ispBlocked) {
            // CATRACA P0 INVIOLÁVEL: pacotes protegidos JAMAIS entram na VPN seletiva!
            if (tvPkg.isNotEmpty() && ProtectedAppsPolicy.isProtected(tvPkg)) {
                val blockedStep = AutoRepairStepResult(
                    stepKey = STEP_SMART_VPN_ACTIVATION,
                    label = "Proteção de rota (Modo Turbo)",
                    ok = false,
                    detail = "Aplicativo protegido pela política de segurança usa sempre internet direta."
                )
                steps.add(blockedStep)
                onStepProgress?.invoke(3, TOTAL_UI_STEPS, blockedStep.label, blockedStep)
                return AutoRepairReport(
                    outcome = AutoRepairOutcomeType.OPTIMIZED_OK,
                    headline = "Sua TV foi otimizada!",
                    detailMessage = "Este aplicativo usa internet direta por segurança. Se ainda travar, chame o suporte abaixo.",
                    resolved = false,
                    steps = steps,
                    tvPackage = tvPkg,
                    vpnActivated = false,
                    ispBlockedDetected = true
                )
            }

            if (tvInstalled && tvPkg.isNotEmpty()) {
                runCatching { gateway.ensureVpnPolicySynced(tvPkg) }
                val vpnState = runCatching {
                    gateway.activateSelectiveVpn(tvPkg, "AUTO_REPAIR_ISP_BLOCK")
                }.getOrDefault(SmartConnectionState.VPN_FAILED)
                val reason = runCatching { gateway.lastVpnReasonCode() }.getOrDefault("")

                return when (vpnState) {
                    SmartConnectionState.VPN_ACTIVE -> {
                        val vpnStep = AutoRepairStepResult(
                            stepKey = STEP_SMART_VPN_ACTIVATION,
                            label = "Modo Turbo ativado",
                            ok = true,
                            detail = "Rota protegida ligada apenas para o seu aplicativo de TV."
                        )
                        steps.add(vpnStep)
                        onStepProgress?.invoke(3, TOTAL_UI_STEPS, vpnStep.label, vpnStep)
                        AutoRepairReport(
                            outcome = AutoRepairOutcomeType.ISP_BLOCK_TURBO_ENABLED,
                            headline = "Detectamos bloqueio da operadora e ligamos o Modo Turbo!",
                            detailMessage = "Sua TV já está protegida contra o bloqueio da operadora. Aperte OK para abrir sua TV.",
                            resolved = true,
                            steps = steps,
                            tvPackage = tvPkg,
                            vpnActivated = true,
                            ispBlockedDetected = true
                        )
                    }

                    SmartConnectionState.VPN_PERMISSION_REQUIRED -> {
                        val vpnStep = AutoRepairStepResult(
                            stepKey = STEP_SMART_VPN_ACTIVATION,
                            label = "Permissão do Modo Turbo",
                            ok = false,
                            detail = "Confirme a permissão na tela da TV para ligar o Modo Turbo."
                        )
                        steps.add(vpnStep)
                        onStepProgress?.invoke(3, TOTAL_UI_STEPS, vpnStep.label, vpnStep)
                        AutoRepairReport(
                            outcome = AutoRepairOutcomeType.ISP_BLOCK_NEEDS_CONSENT,
                            headline = "Detectamos bloqueio da operadora",
                            detailMessage = "Aperte OK em \"Ligar Modo Turbo\" e confirme a permissão na tela para liberar seus canais.",
                            resolved = false,
                            steps = steps,
                            tvPackage = tvPkg,
                            needsVpnConsent = true,
                            ispBlockedDetected = true
                        )
                    }

                    else -> {
                        val vpnStep = AutoRepairStepResult(
                            stepKey = STEP_SMART_VPN_ACTIVATION,
                            label = "Modo Turbo",
                            ok = false,
                            detail = "Não foi possível ligar o Modo Turbo automaticamente${if (reason.isNotBlank()) " ($reason)" else ""}."
                        )
                        steps.add(vpnStep)
                        onStepProgress?.invoke(3, TOTAL_UI_STEPS, vpnStep.label, vpnStep)
                        AutoRepairReport(
                            outcome = AutoRepairOutcomeType.OPTIMIZED_OK,
                            headline = "TV otimizada, mas a operadora segue instável",
                            detailMessage = "Se continuar sem imagem, aperte em \"Ainda não resolveu — Chamar Suporte\" abaixo.",
                            resolved = false,
                            steps = steps,
                            tvPackage = tvPkg,
                            ispBlockedDetected = true
                        )
                    }
                }
            }
        }

        if (!tvInstalled) {
            return AutoRepairReport(
                outcome = AutoRepairOutcomeType.TV_APP_MISSING,
                headline = "Aplicativo de TV não instalado",
                detailMessage = "Aperte em \"Chamar Suporte\" abaixo para seu revendedor enviar o aplicativo da TV.",
                resolved = false,
                steps = steps,
                tvPackage = tvPkg
            )
        }

        return AutoRepairReport(
            outcome = AutoRepairOutcomeType.OPTIMIZED_OK,
            headline = "Sua TV foi otimizada!",
            detailMessage = "Memória liberada, aplicativo conferido e internet funcionando bem. Aperte OK para abrir sua TV.",
            resolved = true,
            steps = steps,
            tvPackage = tvPkg
        )
    }

    private fun sleepSafely(delayMs: Long) {
        if (delayMs <= 0L) return
        try {
            Thread.sleep(delayMs)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }

    companion object {
        const val TOTAL_UI_STEPS: Int = 3
        const val DEFAULT_STEP_DELAY_MS: Long = 900L
        const val HIGH_CACHE_THRESHOLD_MB: Double = 80.0

        const val STEP_RAM_AND_APKS = "RAM_AND_APKS"
        const val STEP_TV_APP_CACHE = "TV_APP_CACHE"
        const val STEP_NETWORK_AND_ISP_PROBE = "NETWORK_AND_ISP_PROBE"
        const val STEP_SMART_VPN_ACTIVATION = "SMART_VPN_ACTIVATION"
    }
}
