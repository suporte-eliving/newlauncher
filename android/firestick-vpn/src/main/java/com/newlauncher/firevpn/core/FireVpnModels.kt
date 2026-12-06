package com.newlauncher.firevpn.core

import com.newlauncher.smartvpn.model.AuthorizedTvApp
import com.newlauncher.smartvpn.model.LicenseSnapshot
import com.newlauncher.smartvpn.model.SignedVpnPolicy
import com.newlauncher.smartvpn.model.SmartConnectionSnapshot
import com.newlauncher.smartvpn.model.VpnServerProfile
import com.newlauncher.smartvpn.player.IspBlockProbeSnapshot

/**
 * Modos de operação oficiais do NewLauncher Fire VPN v1.0.0.
 * - [AUTO_ON_BLOCK] (padrão): monitora 24h em conexão direta e ativa VPN seletiva apenas quando detectar bloqueio da operadora.
 * - [FIXED_24H] (opcional / Modo Turbo): mantém túnel seletivo exclusivamente para o app de TV ativo 24h em segundo plano.
 */
enum class FireVpnMode {
    AUTO_ON_BLOCK,
    FIXED_24H;

    companion object {
        fun fromWire(raw: String?, fallback: FireVpnMode = AUTO_ON_BLOCK): FireVpnMode {
            return when (raw?.trim()?.uppercase()) {
                "FIXED_24H", "FIXED", "TURBO_24H", "ALWAYS_SELECTIVE" -> FIXED_24H
                "AUTO_ON_BLOCK", "AUTO", "ON_DEMAND" -> AUTO_ON_BLOCK
                else -> fallback
            }
        }
    }
}

enum class FireVpnStatusTone {
    DIRECT_OK,
    VPN_ACTIVE,
    PAUSED_OR_WARN,
    ERROR_OR_EXPIRED
}

enum class FireVpnStatusKind {
    GUARDING_DIRECT,
    BLOCK_DETECTED_VPN_ACTIVE,
    FIXED_24H_ACTIVE,
    PAUSED,
    LICENSE_EXPIRED,
    PERMISSION_REQUIRED,
    NO_INTERNET,
    UNSUPPORTED_DEVICE,
    CONNECTING
}

data class FireVpnStatusPresentation(
    val kind: FireVpnStatusKind,
    val title: String,
    val description: String,
    val modeBadge: String,
    val primaryButtonLabel: String,
    val primaryButtonEnabled: Boolean,
    val tone: FireVpnStatusTone
)

data class FireVpnRemoteConfig(
    val deviceType: String = "FIRESTICK_VPN_ONLY",
    val vpnOperationMode: FireVpnMode = FireVpnMode.AUTO_ON_BLOCK,
    val autoStartOnBoot: Boolean = true,
    val protectedAppsExcluded: Boolean = true,
    val fireVpnLatestVersion: String = "1.0.0",
    val fireVpnLatestVersionCode: Int = 10000,
    val fireVpnApkUrl: String = "https://nossacidade.site/firevpn-apk",
    val fireVpnDirectApkUrl: String = ""
)

data class FireVpnShieldConfig(
    val dnsShieldEnabled: Boolean = false,
    val dnsShieldIpv4: String = "10.90.1.1",
    val dnsShieldServerReady: Boolean = false
)

data class FireVpnUpdate(
    val updateJobId: String = "",
    val applicationId: String = "",
    val packageName: String,
    val versionCode: Int,
    val versionName: String,
    val fileSha256: String = "",
    val certSha256: String = "",
    val directDownloadUrl: String,
    val downloadViaVpn: Boolean = false,
    val expiresAtIso: String = "",
    val minApiLevel: Int = 23
)

data class FireVpnSigningKeys(
    val policyHmacSecret: String = "",
    val commandHmacSecret: String = ""
) {
    fun hasAny(): Boolean = policyHmacSecret.isNotBlank() || commandHmacSecret.isNotBlank()
}

data class FireVpnConfigBundle(
    val deviceId: String = "",
    val tenantId: String = "",
    val displayBrand: String = "NewLauncher Fire VPN",
    val supportContact: String = "",
    val tvAppPackage: String = "com.global.unitviptv",
    val tvAppDisplayName: String = "UniTV",
    val authorizedApps: List<AuthorizedTvApp> = emptyList(),
    val vpnPolicy: SignedVpnPolicy? = null,
    val vpnServers: List<VpnServerProfile> = emptyList(),
    val license: LicenseSnapshot? = null,
    val locked: Boolean = false,
    val lockMessage: String = "",
    val fireVpnConfig: FireVpnRemoteConfig = FireVpnRemoteConfig(),
    val shieldConfig: FireVpnShieldConfig = FireVpnShieldConfig(),
    val availableUpdates: List<FireVpnUpdate> = emptyList(),
    val primaryTvAppDownload: FireVpnUpdate? = null,
    val supportBannerMessage: String = ""
)

data class FireVpnUiState(
    val enrolled: Boolean = false,
    val deviceId: String = "",
    val displayBrand: String = "NewLauncher Fire VPN",
    val mode: FireVpnMode = FireVpnMode.AUTO_ON_BLOCK,
    val protectionEnabled: Boolean = true,
    val autoStartOnBoot: Boolean = true,
    val dnsShieldEnabled: Boolean = false,
    val dnsShieldActive: Boolean = false,
    val hasVpnPermission: Boolean = false,
    val compatible: Boolean = true,
    val networkOnline: Boolean = true,
    val networkLabel: String = "Wi-Fi",
    val license: LicenseSnapshot? = null,
    val licenseValid: Boolean = false,
    val locked: Boolean = false,
    val lockMessage: String = "",
    val tvAppPackage: String = "com.global.unitviptv",
    val tvAppDisplayName: String = "UniTV",
    val tvAppInstalled: Boolean = false,
    val authorizedApps: List<AuthorizedTvApp> = emptyList(),
    val canInstallTvApp: Boolean = false,
    val activeServerName: String = "",
    val supportBannerMessage: String = "",
    val lastProbeSnapshot: IspBlockProbeSnapshot? = null,
    val engineSnapshot: SmartConnectionSnapshot? = null,
    val busyActionMessage: String = "",
    val statusPresentation: FireVpnStatusPresentation = FireVpnStatusMapper.map(
        isEnrolled = false,
        isCompatible = true,
        hasVpnPermission = false,
        isLocked = false,
        licenseValid = false,
        protectionEnabled = false,
        mode = FireVpnMode.AUTO_ON_BLOCK,
        snapshot = null,
        networkOnline = true
    )
)
