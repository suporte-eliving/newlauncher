package com.newlauncher.pix.network

import com.newlauncher.pix.BuildConfig
import com.newlauncher.pix.data.AccountRole
import com.newlauncher.pix.data.PairingConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL

sealed class AuthBootstrapResult {
    data class Success(val config: PairingConfig) : AuthBootstrapResult()
    data class MfaRequired(val message: String) : AuthBootstrapResult()
    data class Error(val message: String, val isMfaInvalid: Boolean = false) : AuthBootstrapResult()
}

object PanelAuthClient {

    private const val CONNECT_TIMEOUT_MS = 15_000
    private const val READ_TIMEOUT_MS = 20_000

    fun normalizeServerBaseUrl(rawUrl: String?): String {
        val trimmed = rawUrl?.trim().orEmpty().trimEnd('/')
        if (trimmed.isEmpty()) return BuildConfig.DEFAULT_SERVER_URL
        return if (trimmed.startsWith("https://", ignoreCase = true) || trimmed.startsWith("http://", ignoreCase = true)) {
            trimmed
        } else {
            "https://$trimmed"
        }
    }

    suspend fun loginAndBootstrap(
        serverUrl: String,
        email: String,
        password: String,
        totpCode: String? = null,
    ): AuthBootstrapResult = withContext(Dispatchers.IO) {
        val baseUrl = normalizeServerBaseUrl(serverUrl)
        val loginBody = JSONObject()
            .put("email", email.trim())
            .put("password", password)
        if (!totpCode.isNullOrBlank()) {
            loginBody.put("totp_code", totpCode.trim())
        }

        val loginResp = try {
            executeJsonRequest(
                method = "POST",
                url = "$baseUrl/api/v1/auth/login",
                body = loginBody.toString(),
                headers = emptyMap(),
            )
        } catch (_: Exception) {
            return@withContext AuthBootstrapResult.Error(
                "Não foi possível conectar ao servidor ($baseUrl). Verifique sua internet."
            )
        }

        val loginJson = parseJsonSafely(loginResp.body)
        if (loginResp.statusCode !in 200..299) {
            val errCode = extractErrorCode(loginJson)
            val errMsg = extractErrorMessage(loginJson)
                ?: when (loginResp.statusCode) {
                    401 -> "E-mail ou senha incorretos."
                    423 -> "Conta temporariamente bloqueada por excesso de tentativas. Aguarde e tente novamente."
                    429 -> "Muitas tentativas em sequência. Aguarde alguns instantes."
                    else -> "Falha ao entrar (HTTP ${loginResp.statusCode})."
                }
            val isMfaInvalid = errCode.equals("INVALID_MFA_CODE", ignoreCase = true)
            return@withContext AuthBootstrapResult.Error(errMsg, isMfaInvalid = isMfaInvalid)
        }

        val loginData = unwrapDataObject(loginJson)
        val mfaRequired = loginData.optBoolean("mfa_required", false)
        val accessToken = loginData.optString("access_token", "").trim()

        if (mfaRequired && accessToken.isEmpty()) {
            return@withContext AuthBootstrapResult.MfaRequired(
                "Sua conta utiliza verificação em 2 fatores (MFA). Informe o código de 6 dígitos do seu autenticador ou use o QR Code do painel."
            )
        }

        if (accessToken.isEmpty()) {
            return@withContext AuthBootstrapResult.Error(
                "Resposta de autenticação inesperada do servidor. Tente usar o QR Code do painel."
            )
        }

        // Passo 2: Buscar webhook_url, webhook_token, role e label via /api/v1/pix-app/bootstrap
        val bootstrapResp = try {
            executeJsonRequest(
                method = "GET",
                url = "$baseUrl/api/v1/pix-app/bootstrap",
                body = null,
                headers = mapOf("Authorization" to "Bearer $accessToken"),
            )
        } catch (_: Exception) {
            return@withContext AuthBootstrapResult.Error(
                "Login validado, mas falhou ao buscar a configuração PIX do servidor. Tente novamente."
            )
        }

        val bootstrapJson = parseJsonSafely(bootstrapResp.body)
        if (bootstrapResp.statusCode !in 200..299) {
            val errMsg = extractErrorMessage(bootstrapJson)
                ?: "Erro ao carregar configuração PIX (HTTP ${bootstrapResp.statusCode})."
            return@withContext AuthBootstrapResult.Error(errMsg)
        }

        val data = unwrapDataObject(bootstrapJson)
        val webhookUrl = data.optString("webhook_url", "").trim()
        val webhookToken = data.optString("webhook_token", "").trim()
        val role = AccountRole.fromWire(data.optString("role", "PARTNER"))
        val label = data.optString("label", "").trim().ifEmpty {
            if (role == AccountRole.MASTER) "NewLauncher Master" else "Revendedor NewLauncher"
        }
        val pixKey = data.optString("pix_key", "").trim()

        if (webhookUrl.isEmpty() || webhookToken.isEmpty()) {
            return@withContext AuthBootstrapResult.Error(
                "Configuração de webhook PIX não retornada pelo servidor. Verifique no painel web ou use o QR Code."
            )
        }

        AuthBootstrapResult.Success(
            PairingConfig(
                webhookUrl = webhookUrl,
                webhookToken = webhookToken,
                role = role,
                label = label,
                pixKey = pixKey,
            ),
        )
    }

    internal data class RawHttpResponse(
        val statusCode: Int,
        val body: String,
    )

    internal fun executeJsonRequest(
        method: String,
        url: String,
        body: String?,
        headers: Map<String, String>,
    ): RawHttpResponse {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            useCaches = false
            setRequestProperty("Accept", "application/json")
            setRequestProperty("User-Agent", "NewLauncher-PIX/${BuildConfig.VERSION_NAME} (Android)")
            for ((k, v) in headers) {
                setRequestProperty(k, v)
            }
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
        }

        try {
            if (body != null) {
                conn.outputStream.use { os ->
                    os.write(body.toByteArray(Charsets.UTF_8))
                }
            }
            val code = conn.responseCode
            val stream = if (code in 200..399) conn.inputStream else conn.errorStream
            val responseText = if (stream != null) {
                BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
            } else {
                ""
            }
            return RawHttpResponse(code, responseText)
        } finally {
            conn.disconnect()
        }
    }

    internal fun parseJsonSafely(raw: String): JSONObject {
        return try {
            if (raw.isBlank()) JSONObject() else JSONObject(raw)
        } catch (_: Exception) {
            JSONObject()
        }
    }

    internal fun unwrapDataObject(root: JSONObject): JSONObject {
        val dataObj = root.optJSONObject("data")
        return dataObj ?: root
    }

    internal fun extractErrorMessage(root: JSONObject): String? {
        val errObj = root.optJSONObject("error")
        val fromErr = errObj?.optString("message", "")?.trim()
        if (!fromErr.isNullOrEmpty()) return fromErr
        val fromRoot = root.optString("message", "").trim()
        return fromRoot.ifEmpty { null }
    }

    internal fun extractErrorCode(root: JSONObject): String? {
        val errObj = root.optJSONObject("error")
        val fromErr = errObj?.optString("code", "")?.trim()
        return fromErr?.ifEmpty { null }
    }
}
