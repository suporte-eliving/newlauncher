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
            requestExecutor(
                "POST",
                "$baseUrl/api/v1/auth/login",
                loginBody.toString(),
                emptyMap(),
            )
        } catch (_: Exception) {
            return@withContext AuthBootstrapResult.Error(
                "Não foi possível conectar ao servidor ($baseUrl). Verifique sua internet."
            )
        }

        val loginJson = parseJsonSafely(loginResp.body)
        val loginOutcome = parseLoginResponse(loginResp.statusCode, loginJson)
        val accessToken = when (loginOutcome) {
            is LoginStepOutcome.Authenticated -> loginOutcome.accessToken
            is LoginStepOutcome.MfaRequired -> return@withContext AuthBootstrapResult.MfaRequired(loginOutcome.message)
            is LoginStepOutcome.Error -> return@withContext AuthBootstrapResult.Error(
                loginOutcome.message,
                isMfaInvalid = loginOutcome.isMfaInvalid,
            )
        }

        // Passo 2: Buscar webhook_url, webhook_token, role e label via /api/v1/pix-app/bootstrap
        val bootstrapResp = try {
            requestExecutor(
                "GET",
                "$baseUrl/api/v1/pix-app/bootstrap",
                null,
                mapOf("Authorization" to "Bearer $accessToken"),
            )
        } catch (_: Exception) {
            return@withContext AuthBootstrapResult.Error(
                "Login validado, mas falhou ao buscar a configuração PIX do servidor. Tente novamente."
            )
        }

        val bootstrapJson = parseJsonSafely(bootstrapResp.body)
        parseBootstrapResponse(bootstrapResp.statusCode, bootstrapJson)
    }

    internal sealed class LoginStepOutcome {
        data class Authenticated(val accessToken: String) : LoginStepOutcome()
        data class MfaRequired(val message: String) : LoginStepOutcome()
        data class Error(val message: String, val isMfaInvalid: Boolean = false) : LoginStepOutcome()
    }

    internal fun parseLoginResponse(statusCode: Int, loginJson: JSONObject): LoginStepOutcome {
        if (statusCode !in 200..299) {
            val errCode = extractErrorCode(loginJson)
            val errMsg = extractErrorMessage(loginJson)
                ?: when (statusCode) {
                    401 -> "E-mail ou senha incorretos."
                    423 -> "Conta temporariamente bloqueada por excesso de tentativas. Aguarde e tente novamente."
                    429 -> "Muitas tentativas em sequência. Aguarde alguns instantes."
                    else -> "Falha ao entrar (HTTP $statusCode)."
                }
            val isMfaInvalid = errCode.equals("INVALID_MFA_CODE", ignoreCase = true)
            return LoginStepOutcome.Error(errMsg, isMfaInvalid = isMfaInvalid)
        }

        val loginData = unwrapDataObject(loginJson)
        val mfaRequired = loginData.optBoolean("mfa_required", false)
        val accessToken = loginData.optStringClean("access_token")

        if (mfaRequired) {
            return LoginStepOutcome.MfaRequired(
                "Sua conta utiliza verificação em 2 fatores (MFA). Informe o código de 6 dígitos do seu autenticador ou use o QR Code do painel."
            )
        }

        if (accessToken.isEmpty()) {
            return LoginStepOutcome.Error(
                "Resposta de autenticação inesperada do servidor. Tente usar o QR Code do painel."
            )
        }

        return LoginStepOutcome.Authenticated(accessToken)
    }

    internal fun parseBootstrapResponse(statusCode: Int, bootstrapJson: JSONObject): AuthBootstrapResult {
        if (statusCode !in 200..299) {
            val errMsg = extractErrorMessage(bootstrapJson)
                ?: "Erro ao carregar configuração PIX (HTTP $statusCode)."
            return AuthBootstrapResult.Error(errMsg)
        }

        val data = unwrapDataObject(bootstrapJson)
        val webhookUrl = data.optStringClean("webhook_url")
        val webhookToken = data.optStringClean("webhook_token")
        val role = AccountRole.fromWire(data.optStringClean("role").ifEmpty { "PARTNER" })
        val label = data.optStringClean("label").ifEmpty {
            if (role == AccountRole.MASTER) "NewLauncher Master" else "Revendedor NewLauncher"
        }
        val pixKey = data.optStringClean("pix_key")

        if (webhookUrl.isEmpty() || webhookToken.isEmpty()) {
            return AuthBootstrapResult.Error(
                "Configuração de webhook PIX não retornada pelo servidor. Verifique no painel web ou use o QR Code."
            )
        }

        return AuthBootstrapResult.Success(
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

    internal var requestExecutor: (
        method: String,
        url: String,
        body: String?,
        headers: Map<String, String>,
    ) -> RawHttpResponse = ::executeJsonRequest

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

    private fun JSONObject.optStringClean(key: String): String =
        if (isNull(key)) "" else optString(key, "").trim()

    internal fun extractErrorMessage(root: JSONObject): String? {
        val errObj = root.optJSONObject("error")
        val fromErr = errObj?.optStringClean("message")
        if (!fromErr.isNullOrEmpty()) return fromErr
        val fromRoot = root.optStringClean("message")
        return fromRoot.ifEmpty { null }
    }

    internal fun extractErrorCode(root: JSONObject): String? {
        val errObj = root.optJSONObject("error")
        val fromErr = errObj?.optStringClean("code")
        return fromErr?.ifEmpty { null }
    }
}
