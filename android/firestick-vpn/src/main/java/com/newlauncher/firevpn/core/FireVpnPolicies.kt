package com.newlauncher.firevpn.core

import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.smartvpn.model.SmartConnectionState
import org.json.JSONObject
import java.util.Locale

/**
 * Validação e normalização do código de ativação de 6 dígitos (idêntico ao NewLauncher TV).
 */
object FireVpnActivationCodeValidator {

    fun normalize(raw: String?): String {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) return ""
        val alnumOnly = trimmed.replace("-", "").replace(" ", "")
        if (alnumOnly.length == 6 && alnumOnly.all { it.isDigit() }) {
            return alnumOnly
        }
        if (alnumOnly.length == 8 && alnumOnly.all { it.isLetterOrDigit() }) {
            val upper = alnumOnly.uppercase(Locale.US)
            return "${upper.substring(0, 4)}-${upper.substring(4)}"
        }
        return trimmed
    }

    fun isSixDigitCode(raw: String?): Boolean {
        val norm = normalize(raw)
        return norm.length == 6 && norm.all { it.isDigit() }
    }

    fun isAcceptedActivationInput(raw: String?): Boolean {
        val norm = normalize(raw)
        if (isSixDigitCode(norm)) return true
        // Aceita também código curto de 8 chars (XXXX-XXXX) ou token de provisionamento completo (>= 16 chars)
        val compact = norm.replace("-", "")
        if (compact.length == 8 && compact.all { it.isLetterOrDigit() }) return true
        return norm.length >= 16
    }
}

/**
 * Compatibilidade mínima P0 do Amazon Fire TV Stick (Fire OS 6/7/8 = API >= 23 + VpnService).
 */
object FireVpnCompatibilityPolicy {
    const val MIN_SUPPORTED_API_LEVEL: Int = 23

    fun isDeviceCompatible(apiLevel: Int, hasVpnService: Boolean): Boolean {
        return apiLevel >= MIN_SUPPORTED_API_LEVEL && hasVpnService
    }
}

/**
 * Política pura do Boot Receiver (`FireVpnBootReceiver`).
 * Garante:
 * 1. Sobe apenas o `FireVpnGuardianService` em background (JAMAIS abre Activity no boot);
 * 2. Só sobe se o dispositivo estiver ativado, com auto-start ligado, proteção ligada,
 *    não bloqueado e licença válida.
 */
object FireVpnBootPolicy {
    const val ACTION_BOOT_COMPLETED = "android.intent.action.BOOT_COMPLETED"
    const val ACTION_QUICKBOOT_POWERON = "android.intent.action.QUICKBOOT_POWERON"
    const val ACTION_HTC_QUICKBOOT_POWERON = "com.htc.intent.action.QUICKBOOT_POWERON"
    const val ACTION_MY_PACKAGE_REPLACED = "android.intent.action.MY_PACKAGE_REPLACED"

    val SUPPORTED_ACTIONS: Set<String> = setOf(
        ACTION_BOOT_COMPLETED,
        ACTION_QUICKBOOT_POWERON,
        ACTION_HTC_QUICKBOOT_POWERON,
        ACTION_MY_PACKAGE_REPLACED
    )

    fun shouldStartGuardianOnBoot(
        action: String?,
        isEnrolled: Boolean,
        autoStartOnBoot: Boolean,
        protectionEnabled: Boolean,
        licenseValid: Boolean,
        isLocked: Boolean
    ): Boolean {
        if (action.isNullOrBlank() || action !in SUPPORTED_ACTIONS) return false
        return isEnrolled && autoStartOnBoot && protectionEnabled && licenseValid && !isLocked
    }
}

/**
 * Modo de execução do `FireVpnGuardianService`:
 * - [STOP_SERVICE]: dispositivo não ativado, incompatível ou proteção pausada pelo usuário -> encerra serviço e VPN.
 * - [STANDBY_POLL_ONLY]: dispositivo bloqueado (`LOCK_LAUNCHER`), licença vencida/suspensa ou sem permissão VPN ->
 *   PARA o túnel VPN imediatamente, MAS mantém o loop leve de heartbeat/polling ativo (sem VPN!) para receber
 *   `UNLOCK_LAUNCHER` e `REFRESH_LICENSE` assim que o cliente pagar o PIX!
 * - [FULL_GUARDIAN]: licença ativa, desbloqueado, proteção ligada e permissão concedida -> guarda 24h + VPN seletiva.
 */
enum class FireVpnGuardianRunMode {
    STOP_SERVICE,
    STANDBY_POLL_ONLY,
    FULL_GUARDIAN
}

object FireVpnGuardianLoopPolicy {
    fun resolve(
        isEnrolled: Boolean,
        isCompatible: Boolean,
        protectionEnabled: Boolean,
        licenseValid: Boolean,
        isLocked: Boolean,
        hasVpnPermission: Boolean
    ): FireVpnGuardianRunMode {
        if (!isEnrolled || !isCompatible || !protectionEnabled) {
            return FireVpnGuardianRunMode.STOP_SERVICE
        }
        if (isLocked || !licenseValid || !hasVpnPermission) {
            return FireVpnGuardianRunMode.STANDBY_POLL_ONLY
        }
        return FireVpnGuardianRunMode.FULL_GUARDIAN
    }
}

/**
 * Mapeador puro dos 5 status gigantes PT-BR (mais estados auxiliares claros) do Fire VPN.
 */
object FireVpnStatusMapper {

    const val TITLE_GUARDING_DIRECT = "DE GUARDA — CONEXÃO DIRETA"
    const val TITLE_BLOCK_DETECTED_VPN = "BLOQUEIO DETECTADO — VPN ATIVA"
    const val TITLE_FIXED_24H_ACTIVE = "VPN FIXA 24H ATIVA"
    const val TITLE_PAUSED = "PAUSADA"
    const val TITLE_LICENSE_EXPIRED = "LICENÇA VENCIDA"
    const val TITLE_PERMISSION_REQUIRED = "PERMISSÃO NECESSÁRIA"
    const val TITLE_NO_INTERNET = "SEM INTERNET"
    const val TITLE_UNSUPPORTED = "DISPOSITIVO INCOMPATÍVEL"
    const val TITLE_CONNECTING = "ATIVANDO PROTEÇÃO..."

    fun map(
        isEnrolled: Boolean,
        isCompatible: Boolean,
        hasVpnPermission: Boolean,
        isLocked: Boolean,
        licenseValid: Boolean,
        protectionEnabled: Boolean,
        mode: FireVpnMode,
        snapshot: SmartConnectionSnapshot?,
        networkOnline: Boolean
    ): FireVpnStatusPresentation {
        val modeBadge = if (mode == FireVpnMode.FIXED_24H) "MODO FIXO 24H" else "MODO AUTOMÁTICO"

        if (!isCompatible) {
            return FireVpnStatusPresentation(
                kind = FireVpnStatusKind.UNSUPPORTED_DEVICE,
                title = TITLE_UNSUPPORTED,
                description = "Este dispositivo não suporta VPN por aplicativo (requer Fire OS 6, 7 ou 8 / Android 6+).",
                modeBadge = modeBadge,
                primaryButtonLabel = "INCOMPATÍVEL",
                primaryButtonEnabled = false,
                tone = FireVpnStatusTone.ERROR_OR_EXPIRED
            )
        }

        if (!isEnrolled || isLocked || !licenseValid) {
            return FireVpnStatusPresentation(
                kind = FireVpnStatusKind.LICENSE_EXPIRED,
                title = TITLE_LICENSE_EXPIRED,
                description = "Sua licença está vencida ou suspensa. Fale com seu revendedor para renovar e voltar a proteger o App de TV.",
                modeBadge = "PROTEÇÃO BLOQUEADA",
                primaryButtonLabel = "SINCRONIZAR LICENÇA AGORA",
                primaryButtonEnabled = true,
                tone = FireVpnStatusTone.ERROR_OR_EXPIRED
            )
        }

        if (!networkOnline || snapshot?.state == SmartConnectionState.NETWORK_OFFLINE) {
            return FireVpnStatusPresentation(
                kind = FireVpnStatusKind.NO_INTERNET,
                title = TITLE_NO_INTERNET,
                description = "Fire Stick sem conexão Wi-Fi ou cabo. Assim que a internet voltar, a guarda 24h retoma automaticamente.",
                modeBadge = modeBadge,
                primaryButtonLabel = if (protectionEnabled) "PAUSAR PROTEÇÃO" else "ATIVAR PROTEÇÃO",
                primaryButtonEnabled = true,
                tone = FireVpnStatusTone.ERROR_OR_EXPIRED
            )
        }

        if (!hasVpnPermission || snapshot?.state == SmartConnectionState.VPN_PERMISSION_REQUIRED) {
            return FireVpnStatusPresentation(
                kind = FireVpnStatusKind.PERMISSION_REQUIRED,
                title = TITLE_PERMISSION_REQUIRED,
                description = "Autorize a conexão VPN uma única vez no Fire TV para permitir que a proteção funcione sozinha em segundo plano.",
                modeBadge = modeBadge,
                primaryButtonLabel = "PERMITIR CONEXÃO VPN",
                primaryButtonEnabled = true,
                tone = FireVpnStatusTone.PAUSED_OR_WARN
            )
        }

        if (!protectionEnabled) {
            return FireVpnStatusPresentation(
                kind = FireVpnStatusKind.PAUSED,
                title = TITLE_PAUSED,
                description = "A guarda 24h está pausada e seu App de TV está sem proteção contra bloqueios da operadora.",
                modeBadge = modeBadge,
                primaryButtonLabel = "ATIVAR PROTEÇÃO",
                primaryButtonEnabled = true,
                tone = FireVpnStatusTone.PAUSED_OR_WARN
            )
        }

        if (snapshot?.state == SmartConnectionState.VPN_CONNECTING ||
            snapshot?.state == SmartConnectionState.VPN_VALIDATING
        ) {
            return FireVpnStatusPresentation(
                kind = FireVpnStatusKind.CONNECTING,
                title = TITLE_CONNECTING,
                description = "Conectando túnel seletivo seguro exclusivamente para o seu aplicativo de TV...",
                modeBadge = modeBadge,
                primaryButtonLabel = "PAUSAR PROTEÇÃO",
                primaryButtonEnabled = true,
                tone = FireVpnStatusTone.PAUSED_OR_WARN
            )
        }

        val vpnActive = snapshot?.vpnActive == true || snapshot?.state == SmartConnectionState.VPN_ACTIVE
        if (vpnActive) {
            return if (mode == FireVpnMode.FIXED_24H) {
                FireVpnStatusPresentation(
                    kind = FireVpnStatusKind.FIXED_24H_ACTIVE,
                    title = TITLE_FIXED_24H_ACTIVE,
                    description = "Túnel exclusivo 24h ativo apenas para o App de TV. YouTube, Netflix e Prime seguem direto na sua internet.",
                    modeBadge = "MODO FIXO 24H · ATIVO",
                    primaryButtonLabel = "PAUSAR PROTEÇÃO",
                    primaryButtonEnabled = true,
                    tone = FireVpnStatusTone.VPN_ACTIVE
                )
            } else {
                FireVpnStatusPresentation(
                    kind = FireVpnStatusKind.BLOCK_DETECTED_VPN_ACTIVE,
                    title = TITLE_BLOCK_DETECTED_VPN,
                    description = "Bloqueio de operadora contornado automaticamente! Somente o App de TV está protegido pela VPN.",
                    modeBadge = "AUTO NO BLOQUEIO · VPN LIGADA",
                    primaryButtonLabel = "PAUSAR PROTEÇÃO",
                    primaryButtonEnabled = true,
                    tone = FireVpnStatusTone.VPN_ACTIVE
                )
            }
        }

        return FireVpnStatusPresentation(
            kind = FireVpnStatusKind.GUARDING_DIRECT,
            title = TITLE_GUARDING_DIRECT,
            description = "Sempre de guarda 24h! Sua internet está livre agora — a VPN seletiva liga sozinha se a operadora bloquear.",
            modeBadge = modeBadge,
            primaryButtonLabel = "PAUSAR PROTEÇÃO",
            primaryButtonEnabled = true,
            tone = FireVpnStatusTone.DIRECT_OK
        )
    }
}

/**
 * Construtor puro do payload de ativação `POST /api/v1/device/enroll` (100% testável em JVM).
 */
object FireVpnEnrollmentPayloadBuilder {
    const val DEVICE_TYPE_FIRESTICK_VPN_ONLY = "FIRESTICK_VPN_ONLY"

    fun build(
        activationCode: String,
        devicePublicKey: String,
        wgPublicKey: String,
        initialMode: FireVpnMode = FireVpnMode.AUTO_ON_BLOCK,
        model: String,
        manufacturer: String,
        androidVersion: String,
        apiLevel: Int,
        firmwareBuild: String,
        abi: String,
        cpuInfo: String,
        ramMb: Long,
        storageTotalMb: Long,
        storageFreeMb: Long,
        resolution: String,
        localIp: String,
        packageName: String = "com.newlauncher.firevpn",
        appVersion: String = "1.0.0",
        hasVpnService: Boolean = true,
        supportsPerAppVpn: Boolean = apiLevel >= 23,
        hasGms: Boolean = false,
        ethernetAvailable: Boolean = false
    ): JSONObject {
        val normalizedCode = FireVpnActivationCodeValidator.normalize(activationCode)
        return JSONObject()
            .put("enrollment_token", normalizedCode)
            .put("activation_code", normalizedCode)
            .put("device_type", DEVICE_TYPE_FIRESTICK_VPN_ONLY)
            .put("vpn_operation_mode", initialMode.name)
            .put("device_public_key", devicePublicKey)
            .put("wg_public_key", wgPublicKey)
            .put(
                "hardware",
                JSONObject()
                    .put("model", model.ifBlank { "FireTVStick" })
                    .put("manufacturer", manufacturer.ifBlank { "Amazon" })
                    .put("android_version", androidVersion.ifBlank { "9" })
                    .put("api_level", apiLevel)
                    .put("firmware_build", firmwareBuild)
                    .put("abi", abi.ifBlank { "armeabi-v7a" })
                    .put("cpu_info", cpuInfo)
                    .put("ram_mb", ramMb.coerceAtLeast(0L))
                    .put("storage_total_mb", storageTotalMb.coerceAtLeast(0L))
                    .put("storage_free_mb", storageFreeMb.coerceAtLeast(0L))
                    .put("resolution", resolution)
                    .put("local_ip", localIp)
                    .put("current_launcher", packageName)
                    .put("launcher_version", appVersion)
                    .put("app_version", appVersion)
            )
            .put(
                "capabilities",
                JSONObject()
                    .put("has_vpn_service", hasVpnService)
                    .put("supports_per_app_vpn", supportsPerAppVpn)
                    .put("shared_uid_risk", false)
                    .put("has_gms", hasGms)
                    .put("is_device_owner", false)
                    .put("device_owner_active", false)
                    .put("ethernet_available", ethernetAvailable)
            )
    }
}
