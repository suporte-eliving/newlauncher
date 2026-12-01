package com.newlauncher.pix.core

import com.newlauncher.pix.data.AccountRole
import com.newlauncher.pix.data.PairingConfig
import java.net.URI
import java.net.URLDecoder

sealed class PairingParseResult {
    data class Success(val config: PairingConfig) : PairingParseResult()
    data class Error(val message: String) : PairingParseResult()
}

object PairingUriParser {

    fun parse(rawInput: String?): PairingParseResult {
        val trimmed = rawInput?.trim().orEmpty()
        if (trimmed.isEmpty()) {
            return PairingParseResult.Error("Cole um link ou código de pareamento válido.")
        }

        val uri = try {
            URI(trimmed)
        } catch (_: Exception) {
            return PairingParseResult.Error("Formato de código ou URL inválido.")
        }

        val scheme = uri.scheme?.lowercase().orEmpty()
        return when (scheme) {
            "nlpix" -> parseDeepLink(uri)
            "https", "http" -> parseDirectWebhookUrl(uri)
            else -> PairingParseResult.Error(
                "Link não reconhecido. Use o QR Code do painel (nlpix://pair) ou a URL completa do webhook com ?token=."
            )
        }
    }

    private fun parseDeepLink(uri: URI): PairingParseResult {
        val host = uri.host?.lowercase().orEmpty()
        if (host != "pair") {
            return PairingParseResult.Error("Link nlpix:// inválido (esperado nlpix://pair).")
        }

        val params = parseQueryParams(uri.rawQuery)
        val rawUrl = params["url"]?.trim().orEmpty()
        var token = params["token"]?.trim().orEmpty()
        val labelParam = params["label"]?.trim().orEmpty()
        val roleParam = params["role"]?.trim()?.uppercase().orEmpty()
        val pixKey = (params["pix_key"] ?: params["pixKey"])?.trim().orEmpty()

        if (rawUrl.isEmpty()) {
            return PairingParseResult.Error("Código de pareamento incompleto: URL do webhook ausente.")
        }

        val webhookUri = try {
            URI(rawUrl)
        } catch (_: Exception) {
            return PairingParseResult.Error("URL do webhook contida no QR Code é inválida.")
        }

        val webhookScheme = webhookUri.scheme?.lowercase().orEmpty()
        if (webhookScheme != "https" && webhookScheme != "http") {
            return PairingParseResult.Error("A URL do webhook deve iniciar com https://.")
        }
        if (webhookUri.host.isNullOrBlank()) {
            return PairingParseResult.Error("A URL do webhook não possui domínio válido.")
        }

        // Se o token veio dentro da query da própria URL aninhada, extrai e limpa a URL
        val nestedParams = parseQueryParams(webhookUri.rawQuery)
        if (token.isEmpty()) {
            token = nestedParams["token"]?.trim().orEmpty()
        }
        if (token.length < 8) {
            return PairingParseResult.Error("Código de pareamento incompleto: token de segurança inválido ou ausente.")
        }

        val cleanWebhookUrl = stripQueryAndFragment(webhookUri)
        val role = when (roleParam) {
            "MASTER", "SUPER_ADMIN" -> AccountRole.MASTER
            "PARTNER", "RESELLER" -> AccountRole.PARTNER
            else -> inferRoleFromPath(webhookUri.path)
        }

        val label = labelParam.ifEmpty { inferLabelFromPath(webhookUri.path, role) }

        return PairingParseResult.Success(
            PairingConfig(
                webhookUrl = cleanWebhookUrl,
                webhookToken = token,
                role = role,
                label = label,
                pixKey = pixKey,
            ),
        )
    }

    private fun parseDirectWebhookUrl(uri: URI): PairingParseResult {
        if (uri.host.isNullOrBlank()) {
            return PairingParseResult.Error("URL do webhook sem domínio válido.")
        }
        val path = uri.path.orEmpty()
        if (!path.contains("/webhooks/pix", ignoreCase = true)) {
            return PairingParseResult.Error(
                "A URL informada não parece ser um webhook PIX do NewLauncher (/api/v1/webhooks/pix...)."
            )
        }

        val params = parseQueryParams(uri.rawQuery)
        val token = params["token"]?.trim().orEmpty()
        if (token.length < 8) {
            return PairingParseResult.Error(
                "A URL direta do webhook precisa conter o parâmetro ?token=... completo."
            )
        }

        val role = inferRoleFromPath(path)
        val label = params["label"]?.trim().orEmpty().ifEmpty { inferLabelFromPath(path, role) }
        val cleanUrl = stripQueryAndFragment(uri)

        return PairingParseResult.Success(
            PairingConfig(
                webhookUrl = cleanUrl,
                webhookToken = token,
                role = role,
                label = label,
                pixKey = params["pix_key"]?.trim().orEmpty(),
            ),
        )
    }

    private fun inferRoleFromPath(path: String?): AccountRole {
        val p = path.orEmpty().lowercase()
        return if (p.contains("/pix-master")) AccountRole.MASTER else AccountRole.PARTNER
    }

    private fun inferLabelFromPath(path: String?, role: AccountRole): String {
        if (role == AccountRole.MASTER) return "NewLauncher Master"
        val segments = path.orEmpty().split('/').filter { it.isNotBlank() }
        val pixIndex = segments.indexOfLast { it.equals("pix", ignoreCase = true) }
        val slug = if (pixIndex >= 0 && pixIndex + 1 < segments.size) {
            segments[pixIndex + 1]
        } else {
            null
        }
        return slug?.takeIf { it.isNotBlank() } ?: "Revendedor NewLauncher"
    }

    private fun stripQueryAndFragment(uri: URI): String {
        val portPart = if (uri.port != -1) ":${uri.port}" else ""
        val pathPart = uri.rawPath.orEmpty()
        return "${uri.scheme.lowercase()}://${uri.host}$portPart$pathPart"
    }

    fun parseQueryParams(rawQuery: String?): Map<String, String> {
        if (rawQuery.isNullOrBlank()) return emptyMap()
        val result = LinkedHashMap<String, String>()
        for (pair in rawQuery.split('&')) {
            if (pair.isBlank()) continue
            val eqIdx = pair.indexOf('=')
            val rawKey = if (eqIdx >= 0) pair.substring(0, eqIdx) else pair
            val rawVal = if (eqIdx >= 0) pair.substring(eqIdx + 1) else ""
            val key = decodeComponent(rawKey)
            val value = decodeComponent(rawVal)
            if (key.isNotEmpty()) {
                result[key] = value
            }
        }
        return result
    }

    private fun decodeComponent(value: String): String {
        return try {
            URLDecoder.decode(value, "UTF-8")
        } catch (_: Exception) {
            value
        }
    }
}
