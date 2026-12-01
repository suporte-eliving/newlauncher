package com.newlauncher.pix

import com.newlauncher.pix.data.AccountRole
import com.newlauncher.pix.data.PairingConfig
import com.newlauncher.pix.data.PixEventStatus
import com.newlauncher.pix.network.PanelAuthClient
import com.newlauncher.pix.network.PingResult
import com.newlauncher.pix.network.PixWebhookDispatcher
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PixWebhookDispatcherTest {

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
    fun duplicateIgnoredTakesPrecedenceOverMatched() {
        val raw = """
            {
              "success": true,
              "data": {
                "duplicate_ignored": true,
                "matched": true,
                "match_strategy": "DUPLICATE_IGNORED",
                "matched_customer": null,
                "applied": false
              }
            }
        """.trimIndent()

        val outcome = PixWebhookDispatcher.classifyWebhookResponse(200, AospLikeJsonObject(raw))
        assertTrue(outcome is PixWebhookDispatcher.SendOutcome.Delivered)
        val delivered = outcome as PixWebhookDispatcher.SendOutcome.Delivered
        assertEquals(PixEventStatus.RECEIVED, delivered.status)
        assertEquals("Já processado anteriormente", delivered.detail)
    }

    @Test
    fun matchedClassifiesConfirmedWithCustomerNameAndHandlesAospNullName() {
        val withCustomer = """
            {
              "success": true,
              "data": {
                "matched": true,
                "duplicate_ignored": false,
                "matched_customer": { "id": "c-1", "name": "João Silva" }
              }
            }
        """.trimIndent()
        val res1 = PixWebhookDispatcher.classifyWebhookResponse(200, AospLikeJsonObject(withCustomer))
        assertTrue(res1 is PixWebhookDispatcher.SendOutcome.Delivered)
        assertEquals(PixEventStatus.CONFIRMED, (res1 as PixWebhookDispatcher.SendOutcome.Delivered).status)
        assertEquals("Baixa automática: João Silva", res1.detail)

        val withNullName = """
            {
              "success": true,
              "data": {
                "matched": true,
                "matched_customer": { "name": null }
              }
            }
        """.trimIndent()
        val res2 = PixWebhookDispatcher.classifyWebhookResponse(200, AospLikeJsonObject(withNullName))
        assertTrue(res2 is PixWebhookDispatcher.SendOutcome.Delivered)
        assertEquals(PixEventStatus.CONFIRMED, (res2 as PixWebhookDispatcher.SendOutcome.Delivered).status)
        assertEquals("Baixa automática confirmada", res2.detail)
    }

    @Test
    fun classifiesNeedsReviewIgnoredAndHttpErrorsProperly() {
        val needsReviewJson = AospLikeJsonObject("""{"success":true,"data":{"matched":false,"needs_review":true}}""")
        val reviewRes = PixWebhookDispatcher.classifyWebhookResponse(200, needsReviewJson)
        assertEquals(
            PixWebhookDispatcher.SendOutcome.Delivered(
                PixEventStatus.RECEIVED,
                "Recebido — aguardando vínculo no painel",
            ),
            reviewRes,
        )

        val ignoredJson = AospLikeJsonObject("""{"success":true,"data":{"ignored":true}}""")
        val ignoredRes = PixWebhookDispatcher.classifyWebhookResponse(200, ignoredJson)
        assertEquals(
            PixWebhookDispatcher.SendOutcome.Delivered(
                PixEventStatus.IGNORED_OUTGOING,
                "Ignorado pelo servidor",
            ),
            ignoredRes,
        )

        val authErr = PixWebhookDispatcher.classifyWebhookResponse(401, JSONObject())
        assertTrue(authErr is PixWebhookDispatcher.SendOutcome.PermanentFailure)
        assertEquals(PixEventStatus.AUTH_ERROR, (authErr as PixWebhookDispatcher.SendOutcome.PermanentFailure).status)

        val serverErr = PixWebhookDispatcher.classifyWebhookResponse(503, JSONObject())
        assertTrue(serverErr is PixWebhookDispatcher.SendOutcome.RetryableFailure)
    }

    @Test
    fun parsePingResponseCleansAospNullsAndReturnsPongMetadata() {
        val validPong = AospLikeJsonObject(
            """
            {
              "success": true,
              "data": {
                "pong": true,
                "scope": "MASTER",
                "label": "NewLauncher Master",
                "banks_count": 44
              }
            }
            """.trimIndent(),
        )
        val okRes = PixWebhookDispatcher.parsePingResponse(200, validPong, elapsedMs = 42L)
        assertTrue(okRes is PingResult.Success)
        val ok = okRes as PingResult.Success
        assertEquals(42L, ok.latencyMs)
        assertEquals("NewLauncher Master", ok.serverLabel)
        assertEquals("MASTER", ok.scope)
        assertEquals(44, ok.banksCount)

        val nullMetaPong = AospLikeJsonObject(
            """
            {
              "success": true,
              "data": {
                "pong": true,
                "scope": null,
                "label": null,
                "banks_count": null
              }
            }
            """.trimIndent(),
        )
        val nullRes = PixWebhookDispatcher.parsePingResponse(200, nullMetaPong, elapsedMs = 15L) as PingResult.Success
        assertNull(nullRes.serverLabel)
        assertNull(nullRes.scope)
        assertNull(nullRes.banksCount)
    }

    @Test
    fun sendPingSendsExpectedPayloadVersionAndHeaderAndParsesPong() = runBlocking {
        var receivedMethod: String? = null
        var receivedUrl: String? = null
        var receivedToken: String? = null
        var receivedBody: JSONObject? = null
        val previousExecutor = PanelAuthClient.requestExecutor

        PanelAuthClient.requestExecutor = { method, url, body, headers ->
            receivedMethod = method
            receivedUrl = url
            receivedToken = headers["X-Pix-Webhook-Token"]
            receivedBody = JSONObject(body.orEmpty())
            PanelAuthClient.RawHttpResponse(
                200,
                """
                {
                  "success": true,
                  "data": {
                    "pong": true,
                    "scope": "MASTER",
                    "label": "NewLauncher Master",
                    "banks_count": 44
                  }
                }
                """.trimIndent(),
            )
        }

        try {
            val cfg = PairingConfig(
                webhookUrl = "https://nossacidade.site/api/v1/webhooks/pix-master",
                webhookToken = "secret_webhook_token_123",
                role = AccountRole.MASTER,
                label = "NewLauncher Master",
            )
            val result = PixWebhookDispatcher.sendPing(cfg)
            assertTrue("Esperado PingResult.Success, obtido: $result", result is PingResult.Success)
            val success = result as PingResult.Success
            assertEquals("NewLauncher Master", success.serverLabel)
            assertEquals("MASTER", success.scope)
            assertEquals(44, success.banksCount)

            assertEquals("POST", receivedMethod)
            assertEquals("https://nossacidade.site/api/v1/webhooks/pix-master", receivedUrl)
            assertEquals("secret_webhook_token_123", receivedToken)
            assertEquals(true, receivedBody?.optBoolean("ping", false))
            assertEquals(BuildConfig.VERSION_NAME, receivedBody?.optString("app_version", ""))
        } finally {
            PanelAuthClient.requestExecutor = previousExecutor
        }
    }
}
