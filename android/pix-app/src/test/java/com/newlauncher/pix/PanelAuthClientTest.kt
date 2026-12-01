package com.newlauncher.pix

import com.newlauncher.pix.data.AccountRole
import com.newlauncher.pix.network.AuthBootstrapResult
import com.newlauncher.pix.network.PanelAuthClient
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PanelAuthClientTest {

    /**
     * Simula o comportamento real do `org.json.JSONObject` no AOSP (Android),
     * onde `optString(key, "")` retorna a string literal `"null"` quando o campo
     * existe no JSON com valor `JSONObject.NULL` (`null`).
     */
    private class AospLikeJsonObject(json: String) : JSONObject(json) {
        override fun optString(key: String?, defaultValue: String): String {
            if (opt(key) === JSONObject.NULL) {
                return "null"
            }
            return super.optString(key, defaultValue)
        }

        override fun optString(key: String?): String {
            if (opt(key) === JSONObject.NULL) {
                return "null"
            }
            return super.optString(key)
        }

        override fun optJSONObject(key: String?): JSONObject? {
            val nested = super.optJSONObject(key) ?: return null
            return if (nested is AospLikeJsonObject) nested else AospLikeJsonObject(nested.toString())
        }
    }

    @Test
    fun parseLoginResponseReturnsMfaRequiredEvenWithAospNullAccessToken() {
        val raw = """
            {
              "success": true,
              "data": {
                "mfa_required": true,
                "access_token": null,
                "refresh_token": null,
                "user": {
                  "id": "u-1",
                  "email": "master@nossacidade.site",
                  "role": "super_admin",
                  "mfa_enabled": true
                }
              }
            }
        """.trimIndent()

        val aospJson = AospLikeJsonObject(raw)
        val aospData = aospJson.optJSONObject("data")!!

        // Confirma que o double reproduz exatamente o bug do AOSP
        assertEquals("null", aospData.optString("access_token", ""))
        assertTrue(aospData.isNull("access_token"))

        val outcome = PanelAuthClient.parseLoginResponse(200, aospJson)
        assertTrue(
            "Esperado LoginStepOutcome.MfaRequired, obtido: $outcome",
            outcome is PanelAuthClient.LoginStepOutcome.MfaRequired,
        )
    }

    @Test
    fun parseLoginResponseRejectsNullAccessTokenWhenMfaNotRequiredOnAosp() {
        val raw = """
            {
              "success": true,
              "data": {
                "mfa_required": false,
                "access_token": null,
                "refresh_token": null
              }
            }
        """.trimIndent()

        val aospJson = AospLikeJsonObject(raw)
        assertEquals("null", aospJson.optJSONObject("data")!!.optString("access_token", ""))

        val outcome = PanelAuthClient.parseLoginResponse(200, aospJson)
        assertTrue(
            "Token null nunca deve ser aceito como string 'null'",
            outcome is PanelAuthClient.LoginStepOutcome.Error,
        )
        assertFalse((outcome as PanelAuthClient.LoginStepOutcome.Error).isMfaInvalid)
    }

    @Test
    fun parseLoginResponseExtractsValidAccessToken() {
        val raw = """
            {
              "success": true,
              "data": {
                "access_token": "  jwt-token-abc-123  ",
                "refresh_token": "ref-xyz"
              }
            }
        """.trimIndent()

        val outcome = PanelAuthClient.parseLoginResponse(200, AospLikeJsonObject(raw))
        assertTrue(outcome is PanelAuthClient.LoginStepOutcome.Authenticated)
        assertEquals("jwt-token-abc-123", (outcome as PanelAuthClient.LoginStepOutcome.Authenticated).accessToken)
    }

    @Test
    fun parseLoginResponseFlagsInvalidMfaCodeError() {
        val raw = """
            {
              "success": false,
              "error": {
                "code": "INVALID_MFA_CODE",
                "message": "Código MFA TOTP inválido ou expirado."
              }
            }
        """.trimIndent()

        val outcome = PanelAuthClient.parseLoginResponse(401, AospLikeJsonObject(raw))
        assertTrue(outcome is PanelAuthClient.LoginStepOutcome.Error)
        val err = outcome as PanelAuthClient.LoginStepOutcome.Error
        assertTrue(err.isMfaInvalid)
        assertEquals("Código MFA TOTP inválido ou expirado.", err.message)
    }

    @Test
    fun parseLoginResponseHandlesNullErrorFieldsWithoutReturningLiteralNull() {
        val raw = """
            {
              "success": false,
              "error": {
                "code": null,
                "message": null
              },
              "message": null
            }
        """.trimIndent()

        val outcome = PanelAuthClient.parseLoginResponse(401, AospLikeJsonObject(raw))
        assertTrue(outcome is PanelAuthClient.LoginStepOutcome.Error)
        val err = outcome as PanelAuthClient.LoginStepOutcome.Error
        assertFalse(err.isMfaInvalid)
        assertEquals("E-mail ou senha incorretos.", err.message)
    }

    @Test
    fun parseBootstrapResponseHandlesNullOptionalFieldsCleanlyOnAosp() {
        val raw = """
            {
              "success": true,
              "data": {
                "role": "MASTER",
                "label": null,
                "webhook_url": "https://nossacidade.site/api/v1/webhooks/pix-master",
                "webhook_token": "tok_master_123456",
                "pix_key": null
              }
            }
        """.trimIndent()

        val result = PanelAuthClient.parseBootstrapResponse(200, AospLikeJsonObject(raw))
        assertTrue(result is AuthBootstrapResult.Success)
        val cfg = (result as AuthBootstrapResult.Success).config
        assertEquals(AccountRole.MASTER, cfg.role)
        assertEquals("NewLauncher Master", cfg.label)
        assertEquals("https://nossacidade.site/api/v1/webhooks/pix-master", cfg.webhookUrl)
        assertEquals("tok_master_123456", cfg.webhookToken)
        assertEquals("", cfg.pixKey)
    }

    @Test
    fun loginAndBootstrapEndToEndHandlesMfaInvalidTotpAndSuccessFlow() = runBlocking {
        val capturedBootstrapAuthHeaders = mutableListOf<String>()
        val previousExecutor = PanelAuthClient.requestExecutor

        PanelAuthClient.requestExecutor = { method, url, body, headers ->
            when {
                method == "POST" && url.endsWith("/api/v1/auth/login") -> {
                    val parsed = JSONObject(body.orEmpty())
                    val totp = if (parsed.isNull("totp_code")) "" else parsed.optString("totp_code", "")
                    when (totp) {
                        "" -> PanelAuthClient.RawHttpResponse(
                            200,
                            """{"success":true,"data":{"mfa_required":true,"access_token":null,"refresh_token":null}}""",
                        )

                        "000000" -> PanelAuthClient.RawHttpResponse(
                            401,
                            """{"success":false,"error":{"code":"INVALID_MFA_CODE","message":"Código MFA inválido."}}""",
                        )

                        "123456" -> PanelAuthClient.RawHttpResponse(
                            200,
                            """{"success":true,"data":{"access_token":"jwt_valid_999","refresh_token":"ref_999"}}""",
                        )

                        else -> PanelAuthClient.RawHttpResponse(
                            401,
                            """{"success":false,"error":{"code":"UNAUTHORIZED","message":"Credenciais inválidas."}}""",
                        )
                    }
                }

                method == "GET" && url.endsWith("/api/v1/pix-app/bootstrap") -> {
                    capturedBootstrapAuthHeaders.add(headers["Authorization"].orEmpty())
                    PanelAuthClient.RawHttpResponse(
                        200,
                        """
                        {
                          "success": true,
                          "data": {
                            "role": "PARTNER",
                            "label": "TopFlix Revenda",
                            "webhook_url": "https://nossacidade.site/api/v1/webhooks/pix/topflix",
                            "webhook_token": "wh_tok_topflix_987654",
                            "pix_key": "pix@topflix.com"
                          }
                        }
                        """.trimIndent(),
                    )
                }

                else -> error("Unexpected HTTP call: $method $url")
            }
        }

        try {
            // 1) Sem TOTP -> MfaRequired (NÃO chama /bootstrap!)
            val mfaRes = PanelAuthClient.loginAndBootstrap(
                serverUrl = "https://nossacidade.site",
                email = "admin@test.com",
                password = "secret",
                totpCode = null,
            )
            assertTrue("Esperado MfaRequired, obtido: $mfaRes", mfaRes is AuthBootstrapResult.MfaRequired)
            assertTrue("Bootstrap não deve ser chamado quando MFA é exigido", capturedBootstrapAuthHeaders.isEmpty())

            // 2) TOTP inválido -> Error(isMfaInvalid = true)
            val invalidMfaRes = PanelAuthClient.loginAndBootstrap(
                serverUrl = "https://nossacidade.site",
                email = "admin@test.com",
                password = "secret",
                totpCode = "000000",
            )
            assertTrue(invalidMfaRes is AuthBootstrapResult.Error)
            assertTrue((invalidMfaRes as AuthBootstrapResult.Error).isMfaInvalid)
            assertEquals("Código MFA inválido.", invalidMfaRes.message)

            // 3) TOTP válido -> Success + Authorization: Bearer jwt_valid_999
            val successRes = PanelAuthClient.loginAndBootstrap(
                serverUrl = "https://nossacidade.site",
                email = "admin@test.com",
                password = "secret",
                totpCode = "123456",
            )
            assertTrue("Esperado Success, obtido: $successRes", successRes is AuthBootstrapResult.Success)
            val cfg = (successRes as AuthBootstrapResult.Success).config
            assertEquals(AccountRole.PARTNER, cfg.role)
            assertEquals("TopFlix Revenda", cfg.label)
            assertEquals("https://nossacidade.site/api/v1/webhooks/pix/topflix", cfg.webhookUrl)
            assertEquals("wh_tok_topflix_987654", cfg.webhookToken)
            assertEquals("pix@topflix.com", cfg.pixKey)
            assertEquals(listOf("Bearer jwt_valid_999"), capturedBootstrapAuthHeaders)
        } finally {
            PanelAuthClient.requestExecutor = previousExecutor
        }
    }
}
