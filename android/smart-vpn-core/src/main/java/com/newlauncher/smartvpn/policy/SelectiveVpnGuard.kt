package com.newlauncher.smartvpn.policy

import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.DeviceCapabilities
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.SecurityAuditEvent
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.SmartConnectionState
import com.newlauncher.smartvpn.model.VpnPeerConfig

/**
 * Abstração de inspeção de pacotes instalados (implementação real usa PackageManager;
 * testes usam fake auditável determinístico).
 */
interface PackageInspector {
    fun isPackageInstalled(packageName: String): Boolean
    fun getSigningCertificateSha256(packageName: String): String?

    /**
     * Retorna todos os hashes SHA-256 válidos associados ao pacote instalado
     * (suporta rotação de chave APK v3 e múltiplos signers ativos).
     */
    fun getSigningCertificatesSha256(packageName: String): Set<String> =
        getSigningCertificateSha256(packageName)?.let { setOf(it) } ?: emptySet()

    fun getSharedUserId(packageName: String): String?
    fun getPackagesSharingUserId(packageName: String): Set<String>
}

/**
 * Handle auditável de uma interface TUN estabelecida.
 */
data class EstablishedTunnelHandle(
    val sessionId: String,
    val allowedPackages: Set<String>,
    val fd: Int,
    val establishedAtEpochMs: Long
)

/**
 * Gateway auditável sobre `VpnService.Builder`.
 * Permite aplicar `addAllowedApplication(pkg)` estritamente e comprovar que
 * `addDisallowedApplication` NUNCA é chamado e `establish()` NUNCA ocorre com lista vazia.
 */
interface VpnBuilderGateway {
    fun resetBuilder()
    fun addAllowedApplication(packageName: String): Boolean
    fun addDisallowedApplication(packageName: String): Boolean
    fun establish(peerConfig: VpnPeerConfig, allowedPackages: Set<String>, nowEpochMs: Long): EstablishedTunnelHandle?
    fun protectSocket(socketFd: Int): Boolean
    fun teardown()
    fun isAnotherVpnActive(): Boolean
    fun getActiveOtherVpnPackage(): String?
    fun getAllowedApplicationsSnapshot(): Set<String>
    fun getDisallowedApplicationsSnapshot(): Set<String>
}

/**
 * Violação registrada por um dos 8 Guardiões Obrigatórios da Seção 5.
 */
data class GuardViolation(
    val guardianNumber: Int,
    val code: String,
    val message: String,
    val resultingState: SmartConnectionState,
    val securityEventType: String? = null,
    val offendingPackage: String? = null
)

/**
 * Resultado consolidado da avaliação de segurança pré-estabelecimento do túnel.
 */
sealed class GuardEvaluationResult {
    data class Approved(
        val approvedPackages: Set<String>,
        val auditTrail: List<String>
    ) : GuardEvaluationResult()

    data class Denied(
        val violations: List<GuardViolation>,
        val resultingState: SmartConnectionState,
        val securityEvents: List<SecurityAuditEvent>,
        val auditTrail: List<String>
    ) : GuardEvaluationResult()
}

/**
 * Implementa os 8 Guardiões Obrigatórios da Seção 5 + Proteção contra VPN de Terceiros
 * antes de qualquer chamada a `VpnService.Builder.establish()`.
 *
 * 1) Existe aplicativo de TV autorizado?
 * 2) Aplicativo está instalado no dispositivo?
 * 3) Certificado SHA-256 instalado corresponde à versão autorizada?
 * 4) Dispositivo possui licença válida (não suspensa/expirada/revogada)?
 * 5) Política recebida está íntegra, válida e com assinatura criptográfica válida?
 * 6) Aplicativo pertence à lista positiva estrita e NÃO pertence à lista de protegidos?
 * 7) `VpnService.Builder.addAllowedApplication(pkg)` retornou sucesso para >= 1 pacote (sem fallback global)?
 * 8) Firmware suporta isolamento por aplicativo E não há vazamento por `sharedUserId`?
 */
class SelectiveVpnGuard(
    private val packageInspector: PackageInspector,
    private val policyVerifier: PolicyIntegrityVerifier
) {

    /**
     * Executa os Guardiões 1..6 e 8 + detecção de conflito com outra VPN do proprietário,
     * retornando os pacotes estritamente aprovados para o Guardião 7.
     */
    fun evaluatePreConditions(
        policy: SignedVpnPolicy?,
        license: LicenseSnapshot?,
        capabilities: DeviceCapabilities,
        builderGateway: VpnBuilderGateway? = null,
        targetPackagesFilter: Set<String>? = null,
        nowEpochMs: Long,
        controlPlaneOffline: Boolean = false
    ): GuardEvaluationResult {
        val violations = mutableListOf<GuardViolation>()
        val securityEvents = mutableListOf<SecurityAuditEvent>()
        val audit = mutableListOf<String>()

        // Checagem Anti-Conflito: NUNCA substituir silenciosamente outra VPN do proprietário
        val otherVpnActive = capabilities.thirdPartyVpnActive || (builderGateway?.isAnotherVpnActive() == true)
        if (otherVpnActive) {
            val otherPkg = capabilities.thirdPartyVpnPackage ?: builderGateway?.getActiveOtherVpnPackage() ?: "unknown_vpn"
            val violation = GuardViolation(
                guardianNumber = 0,
                code = "THIRD_PARTY_VPN_ACTIVE",
                message = "Outra VPN do proprietário ($otherPkg) já está ativa; substituição silenciosa proibida.",
                resultingState = SmartConnectionState.POLICY_RESTRICTED,
                securityEventType = "THIRD_PARTY_VPN_CONFLICT_AVOIDED",
                offendingPackage = otherPkg
            )
            violations += violation
            securityEvents += SecurityAuditEvent(
                eventType = violation.securityEventType!!,
                severity = "WARNING",
                packageName = otherPkg,
                details = violation.message,
                occurredAtEpochMs = nowEpochMs
            )
            audit += "ANTI_CONFLICT_FAIL: $otherPkg"
            return GuardEvaluationResult.Denied(violations, SmartConnectionState.POLICY_RESTRICTED, securityEvents, audit)
        }
        audit += "ANTI_CONFLICT_OK"

        // Guardião 8 (parte firmware): dispositivo suporta VpnService e isolamento por aplicativo?
        if (!capabilities.hasVpnService || !capabilities.supportsPerAppVpn || capabilities.hasSharedUidLeakRisk) {
            val reason = when {
                !capabilities.hasVpnService -> "Dispositivo não possui suporte a android.net.VpnService."
                !capabilities.supportsPerAppVpn -> "Firmware não suporta isolamento por aplicativo (addAllowedApplication)."
                else -> "Firmware sinalizado com risco de vazamento de sharedUserId."
            }
            violations += GuardViolation(
                guardianNumber = 8,
                code = "FIRMWARE_ISOLATION_UNSUPPORTED",
                message = reason,
                resultingState = SmartConnectionState.UNSUPPORTED_DEVICE,
                securityEventType = "UNSUPPORTED_FIRMWARE_ISOLATION"
            )
            securityEvents += SecurityAuditEvent(
                eventType = "UNSUPPORTED_FIRMWARE_ISOLATION",
                severity = "CRITICAL",
                details = reason,
                occurredAtEpochMs = nowEpochMs
            )
            audit += "G8_FIRMWARE_FAIL: $reason"
            return GuardEvaluationResult.Denied(violations, SmartConnectionState.UNSUPPORTED_DEVICE, securityEvents, audit)
        }
        audit += "G8_FIRMWARE_OK"

        // Guardião 4: licença válida?
        if (license == null || !license.isValid(nowEpochMs, controlPlaneOffline)) {
            val reason = if (license == null) {
                "Nenhuma licença válida presente no dispositivo."
            } else {
                "Licença ${license.licenseId} inválida/bloqueada (status=${license.status}, expiresAt=${license.expiresAtEpochMs})."
            }
            violations += GuardViolation(
                guardianNumber = 4,
                code = "DEVICE_LICENSE_INVALID",
                message = reason,
                resultingState = SmartConnectionState.POLICY_RESTRICTED,
                securityEventType = "VPN_DENIED_INVALID_LICENSE"
            )
            securityEvents += SecurityAuditEvent(
                eventType = "VPN_DENIED_INVALID_LICENSE",
                severity = "WARNING",
                details = reason,
                occurredAtEpochMs = nowEpochMs
            )
            audit += "G4_LICENSE_FAIL: $reason"
            return GuardEvaluationResult.Denied(violations, SmartConnectionState.POLICY_RESTRICTED, securityEvents, audit)
        }
        audit += "G4_LICENSE_OK"

        // Guardião 5: política presente, íntegra e assinatura criptográfica válida?
        if (policy == null) {
            val violation = GuardViolation(
                guardianNumber = 5,
                code = "POLICY_MISSING",
                message = "Política VPN assinada ausente.",
                resultingState = SmartConnectionState.POLICY_RESTRICTED,
                securityEventType = "POLICY_MISSING"
            )
            violations += violation
            securityEvents += SecurityAuditEvent("POLICY_MISSING", "WARNING", null, violation.message, nowEpochMs)
            audit += "G5_POLICY_FAIL: missing"
            return GuardEvaluationResult.Denied(violations, SmartConnectionState.POLICY_RESTRICTED, securityEvents, audit)
        }
        val verification = policyVerifier.verify(policy, nowEpochMs)
        if (!verification.isValid) {
            violations += GuardViolation(
                guardianNumber = 5,
                code = verification.code,
                message = verification.message,
                resultingState = SmartConnectionState.POLICY_RESTRICTED,
                securityEventType = "INVALID_VPN_POLICY_SIGNATURE"
            )
            securityEvents += SecurityAuditEvent(
                eventType = "INVALID_VPN_POLICY_SIGNATURE",
                severity = "CRITICAL",
                details = "${verification.code}: ${verification.message}",
                occurredAtEpochMs = nowEpochMs
            )
            audit += "G5_POLICY_FAIL: ${verification.code}"
            return GuardEvaluationResult.Denied(violations, SmartConnectionState.POLICY_RESTRICTED, securityEvents, audit)
        }
        audit += "G5_POLICY_OK"

        // Guardião 6 (verificação da política inteira): rejeita qualquer tentativa de incluir app protegido!
        val protectedInPolicy = policy.allowedApps.filter { app ->
            app.vpnAuthorized && ProtectedAppsPolicy.isProtected(app.packageName)
        }
        if (protectedInPolicy.isNotEmpty()) {
            protectedInPolicy.forEach { badApp ->
                val msg = ProtectedAppsPolicy.getProtectionReason(badApp.packageName)
                    ?: "Pacote protegido '${badApp.packageName}' proibido na VPN."
                violations += GuardViolation(
                    guardianNumber = 6,
                    code = "PROTECTED_APP_IN_VPN_POLICY",
                    message = msg,
                    resultingState = SmartConnectionState.POLICY_RESTRICTED,
                    securityEventType = "PROTECTED_APP_VPN_ATTEMPT",
                    offendingPackage = badApp.packageName
                )
                securityEvents += SecurityAuditEvent(
                    eventType = "PROTECTED_APP_VPN_ATTEMPT",
                    severity = "CRITICAL",
                    packageName = badApp.packageName,
                    details = msg,
                    occurredAtEpochMs = nowEpochMs
                )
            }
            audit += "G6_PROTECTED_FAIL: ${protectedInPolicy.map { it.packageName }}"
            return GuardEvaluationResult.Denied(violations, SmartConnectionState.POLICY_RESTRICTED, securityEvents, audit)
        }

        // Guardião 1: existe ao menos um aplicativo de TV autorizado com vpnAuthorized == true?
        val normalizedFilter = targetPackagesFilter?.map { ProtectedAppsPolicy.normalizePackageName(it) }?.toSet()
        val candidateApps: List<AuthorizedTvApp> = policy.allowedApps.filter { app ->
            app.vpnAuthorized && (normalizedFilter == null || ProtectedAppsPolicy.normalizePackageName(app.packageName) in normalizedFilter)
        }
        if (candidateApps.isEmpty()) {
            violations += GuardViolation(
                guardianNumber = 1,
                code = "AUTHORIZED_TV_APP_ABSENT",
                message = "Nenhum aplicativo de TV comercial autorizado para VPN na política.",
                resultingState = SmartConnectionState.POLICY_RESTRICTED
            )
            audit += "G1_APP_PRESENT_FAIL"
            return GuardEvaluationResult.Denied(violations, SmartConnectionState.POLICY_RESTRICTED, securityEvents, audit)
        }
        audit += "G1_APP_PRESENT_OK (${candidateApps.size})"

        // Valida Guardiões 6 (individual), 2 (instalado), 3 (certificado SHA-256) e 8 (sharedUserId)
        val approvedPackages = LinkedHashSet<String>()
        val candidatePackageSet = candidateApps.map { ProtectedAppsPolicy.normalizePackageName(it.packageName) }.toSet()

        for (app in candidateApps) {
            val normalizedPkg = ProtectedAppsPolicy.normalizePackageName(app.packageName)

            // Guardião 6 (redundância explícita por item)
            if (ProtectedAppsPolicy.isProtected(normalizedPkg)) {
                val msg = ProtectedAppsPolicy.getProtectionReason(normalizedPkg) ?: "Pacote protegido."
                violations += GuardViolation(
                    guardianNumber = 6,
                    code = "PROTECTED_APP_REJECTED",
                    message = msg,
                    resultingState = SmartConnectionState.POLICY_RESTRICTED,
                    securityEventType = "PROTECTED_APP_VPN_ATTEMPT",
                    offendingPackage = normalizedPkg
                )
                securityEvents += SecurityAuditEvent(
                    eventType = "PROTECTED_APP_VPN_ATTEMPT",
                    severity = "CRITICAL",
                    packageName = normalizedPkg,
                    details = msg,
                    occurredAtEpochMs = nowEpochMs
                )
                continue
            }

            // Guardião 2: aplicativo está efetivamente instalado?
            if (!packageInspector.isPackageInstalled(normalizedPkg)) {
                violations += GuardViolation(
                    guardianNumber = 2,
                    code = "AUTHORIZED_TV_APP_NOT_INSTALLED",
                    message = "Aplicativo autorizado '$normalizedPkg' não está instalado no aparelho.",
                    resultingState = SmartConnectionState.POLICY_RESTRICTED,
                    offendingPackage = normalizedPkg
                )
                audit += "G2_INSTALLED_FAIL: $normalizedPkg"
                continue
            }

            // Guardião 3: certificado SHA-256 corresponde à versão autorizada
            // (compatível com rotação APK v3 / múltiplos signers e lista trustedCertSha256s do backend — "Caso Fátima")
            val expectedCert = ProtectedAppsPolicy.normalizeSha256(app.expectedCertSha256)
            val acceptedCerts = buildSet {
                if (expectedCert.isNotBlank() && expectedCert != "PENDING_APK_CERT") {
                    add(expectedCert)
                }
                for (rawTrusted in app.trustedCertSha256s) {
                    val normTrusted = ProtectedAppsPolicy.normalizeSha256(rawTrusted)
                    if (normTrusted.isNotBlank() && normTrusted != "PENDING_APK_CERT") {
                        add(normTrusted)
                    }
                }
            }
            val actualCerts = packageInspector.getSigningCertificatesSha256(normalizedPkg)
                .map { ProtectedAppsPolicy.normalizeSha256(it) }
                .filter { it.isNotBlank() }
                .toSet()
            val primaryCert = packageInspector.getSigningCertificateSha256(normalizedPkg)
                ?.let { ProtectedAppsPolicy.normalizeSha256(it) }
                ?: actualCerts.firstOrNull()
            val allCandidateCerts = if (!primaryCert.isNullOrBlank()) actualCerts + primaryCert else actualCerts
            if (acceptedCerts.isEmpty() || allCandidateCerts.isEmpty() || allCandidateCerts.none { it in acceptedCerts }) {
                val msg = "Certificado SHA-256 divergente para '$normalizedPkg' (esperado=$expectedCert, confiáveis=${acceptedCerts.size}, encontrado=$primaryCert)."
                violations += GuardViolation(
                    guardianNumber = 3,
                    code = "SIGNING_CERTIFICATE_MISMATCH",
                    message = msg,
                    resultingState = SmartConnectionState.POLICY_RESTRICTED,
                    securityEventType = "SIGNING_CERTIFICATE_MISMATCH",
                    offendingPackage = normalizedPkg
                )
                securityEvents += SecurityAuditEvent(
                    eventType = "SIGNING_CERTIFICATE_MISMATCH",
                    severity = "CRITICAL",
                    packageName = normalizedPkg,
                    details = msg,
                    occurredAtEpochMs = nowEpochMs
                )
                audit += "G3_CERT_FAIL: $normalizedPkg"
                continue
            }

            // Guardião 8 (parte sharedUserId): nenhum outro pacote não autorizado pode compartilhar o UID!
            val sharedUid = packageInspector.getSharedUserId(normalizedPkg)
            val peersOnSameUid = packageInspector.getPackagesSharingUserId(normalizedPkg)
                .map { ProtectedAppsPolicy.normalizePackageName(it) }
                .filter { it.isNotEmpty() && it != normalizedPkg }
            val unauthorizedSharedPeers = peersOnSameUid.filter { peer ->
                peer !in candidatePackageSet || ProtectedAppsPolicy.isProtected(peer)
            }
            if (unauthorizedSharedPeers.isNotEmpty()) {
                val msg = "Vazamento de sharedUserId ('$sharedUid') detectado em '$normalizedPkg' com pacotes não autorizados: $unauthorizedSharedPeers."
                violations += GuardViolation(
                    guardianNumber = 8,
                    code = "SHARED_UID_LEAK_DETECTED",
                    message = msg,
                    resultingState = SmartConnectionState.UNSUPPORTED_DEVICE,
                    securityEventType = "SHARED_UID_LEAK_BLOCKED",
                    offendingPackage = normalizedPkg
                )
                securityEvents += SecurityAuditEvent(
                    eventType = "SHARED_UID_LEAK_BLOCKED",
                    severity = "CRITICAL",
                    packageName = normalizedPkg,
                    details = msg,
                    occurredAtEpochMs = nowEpochMs
                )
                audit += "G8_SHARED_UID_FAIL: $normalizedPkg -> $unauthorizedSharedPeers"
                continue
            }

            approvedPackages += normalizedPkg
            audit += "APP_APPROVED: $normalizedPkg"
        }

        if (approvedPackages.isEmpty()) {
            val resultingState = if (violations.any { it.resultingState == SmartConnectionState.UNSUPPORTED_DEVICE }) {
                SmartConnectionState.UNSUPPORTED_DEVICE
            } else {
                SmartConnectionState.POLICY_RESTRICTED
            }
            return GuardEvaluationResult.Denied(violations, resultingState, securityEvents, audit)
        }

        return GuardEvaluationResult.Approved(approvedPackages, audit)
    }

    /**
     * Executa o Guardião 7: aplica `addAllowedApplication(pkg)` para os pacotes aprovados,
     * PROÍBE estritamente qualquer chamada a `addDisallowedApplication`, e ABORTA sem
     * jamais chamar `establish()` se nenhum pacote for aceito pelo VpnService.Builder.
     */
    fun applyStrictAllowlistAndEstablish(
        approvedPackages: Set<String>,
        builderGateway: VpnBuilderGateway,
        peerConfig: VpnPeerConfig,
        nowEpochMs: Long
    ): EstablishmentOutcome {
        val audit = mutableListOf<String>()

        // Segunda barreira de defesa: nenhum pacote protegido ou lista vazia entra no Builder
        if (approvedPackages.isEmpty()) {
            val violation = GuardViolation(
                guardianNumber = 7,
                code = "ALLOWLIST_EMPTY_ABORT",
                message = "Lista positiva vazia: establish() estritamente abortado (sem fallback global).",
                resultingState = SmartConnectionState.POLICY_RESTRICTED,
                securityEventType = "EMPTY_ALLOWLIST_BLOCKED"
            )
            return EstablishmentOutcome.Rejected(
                violation = violation,
                securityEvent = SecurityAuditEvent(
                    eventType = "EMPTY_ALLOWLIST_BLOCKED",
                    severity = "CRITICAL",
                    details = violation.message,
                    occurredAtEpochMs = nowEpochMs
                ),
                auditTrail = listOf("G7_EMPTY_INPUT_ABORT")
            )
        }

        val protectedLeak = approvedPackages.firstOrNull { ProtectedAppsPolicy.isProtected(it) }
        if (protectedLeak != null) {
            val violation = GuardViolation(
                guardianNumber = 6,
                code = "PROTECTED_APP_AT_BUILDER_BARRIER",
                message = "Tentativa de aplicar pacote protegido '$protectedLeak' no VpnService.Builder bloqueada.",
                resultingState = SmartConnectionState.POLICY_RESTRICTED,
                securityEventType = "PROTECTED_APP_VPN_ATTEMPT",
                offendingPackage = protectedLeak
            )
            return EstablishmentOutcome.Rejected(
                violation = violation,
                securityEvent = SecurityAuditEvent(
                    eventType = "PROTECTED_APP_VPN_ATTEMPT",
                    severity = "CRITICAL",
                    packageName = protectedLeak,
                    details = violation.message,
                    occurredAtEpochMs = nowEpochMs
                ),
                auditTrail = listOf("G6_BUILDER_BARRIER_BLOCK: $protectedLeak")
            )
        }

        // Checagem final de VPN de terceiro antes de tocar no Builder
        if (builderGateway.isAnotherVpnActive()) {
            val otherPkg = builderGateway.getActiveOtherVpnPackage() ?: "unknown_vpn"
            val violation = GuardViolation(
                guardianNumber = 0,
                code = "THIRD_PARTY_VPN_ACTIVE",
                message = "Outra VPN ativa ($otherPkg) detectada imediatamente antes do establish().",
                resultingState = SmartConnectionState.POLICY_RESTRICTED,
                securityEventType = "THIRD_PARTY_VPN_CONFLICT_AVOIDED",
                offendingPackage = otherPkg
            )
            return EstablishmentOutcome.Rejected(
                violation = violation,
                securityEvent = SecurityAuditEvent(
                    eventType = "THIRD_PARTY_VPN_CONFLICT_AVOIDED",
                    severity = "WARNING",
                    packageName = otherPkg,
                    details = violation.message,
                    occurredAtEpochMs = nowEpochMs
                ),
                auditTrail = listOf("ANTI_CONFLICT_PRE_ESTABLISH_ABORT: $otherPkg")
            )
        }

        builderGateway.resetBuilder()
        val successfullyAdded = LinkedHashSet<String>()

        for (pkg in approvedPackages) {
            val normalized = ProtectedAppsPolicy.normalizePackageName(pkg)
            if (ProtectedAppsPolicy.isProtected(normalized)) {
                audit += "G6_SKIP_PROTECTED: $normalized"
                continue
            }
            val added = try {
                builderGateway.addAllowedApplication(normalized)
            } catch (_: Throwable) {
                false
            }
            if (added) {
                successfullyAdded += normalized
                audit += "G7_ADD_ALLOWED_OK: $normalized"
            } else {
                audit += "G7_ADD_ALLOWED_FAIL: $normalized"
            }
        }

        // Guardião 7: se 0 pacotes foram aceitos, ABORTA SEM CHAMAR establish() (ZERO fallback global!)
        if (successfullyAdded.isEmpty()) {
            builderGateway.resetBuilder()
            val violation = GuardViolation(
                guardianNumber = 7,
                code = "ADD_ALLOWED_APPLICATION_FAILED_ALL",
                message = "addAllowedApplication() falhou para todos os pacotes aprovados; establish() ABORTADO sem fallback global.",
                resultingState = SmartConnectionState.UNSUPPORTED_DEVICE,
                securityEventType = "VPN_ALLOWLIST_EMPTY_ABORTED"
            )
            return EstablishmentOutcome.Rejected(
                violation = violation,
                securityEvent = SecurityAuditEvent(
                    eventType = "VPN_ALLOWLIST_EMPTY_ABORTED",
                    severity = "CRITICAL",
                    details = violation.message,
                    occurredAtEpochMs = nowEpochMs
                ),
                auditTrail = audit + "G7_ABORT_NO_ESTABLISH"
            )
        }

        // Trava extra: garante que nenhum pacote entrou em disallowedApplications
        if (builderGateway.getDisallowedApplicationsSnapshot().isNotEmpty()) {
            builderGateway.resetBuilder()
            val violation = GuardViolation(
                guardianNumber = 7,
                code = "DISALLOWED_LIST_PROHIBITED",
                message = "Uso de addDisallowedApplication detectado no Builder; abortado por política estrita.",
                resultingState = SmartConnectionState.POLICY_RESTRICTED,
                securityEventType = "DISALLOWED_API_VIOLATION"
            )
            return EstablishmentOutcome.Rejected(
                violation = violation,
                securityEvent = SecurityAuditEvent(
                    eventType = "DISALLOWED_API_VIOLATION",
                    severity = "CRITICAL",
                    details = violation.message,
                    occurredAtEpochMs = nowEpochMs
                ),
                auditTrail = audit + "G7_DISALLOWED_DETECTED_ABORT"
            )
        }

        val handle = try {
            builderGateway.establish(peerConfig, successfullyAdded, nowEpochMs)
        } catch (_: Throwable) {
            null
        }

        return if (handle == null) {
            EstablishmentOutcome.EstablishFailed(
                code = "VPN_ESTABLISH_RETURNED_NULL",
                message = "VpnService.Builder.establish() retornou nulo ou lançou exceção.",
                auditTrail = audit + "ESTABLISH_FAILED"
            )
        } else {
            EstablishmentOutcome.Established(
                handle = handle,
                auditTrail = audit + "G7_ESTABLISHED_SELECTIVE: $successfullyAdded"
            )
        }
    }
}

sealed class EstablishmentOutcome {
    data class Established(
        val handle: EstablishedTunnelHandle,
        val auditTrail: List<String>
    ) : EstablishmentOutcome()

    data class Rejected(
        val violation: GuardViolation,
        val securityEvent: SecurityAuditEvent?,
        val auditTrail: List<String>
    ) : EstablishmentOutcome()

    data class EstablishFailed(
        val code: String,
        val message: String,
        val auditTrail: List<String>
    ) : EstablishmentOutcome()
}
