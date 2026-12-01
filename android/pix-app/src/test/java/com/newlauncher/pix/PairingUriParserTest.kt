package com.newlauncher.pix

import com.newlauncher.pix.core.PairingParseResult
import com.newlauncher.pix.core.PairingUriParser
import com.newlauncher.pix.data.AccountRole
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingUriParserTest {

    @Test
    fun parsesNlpixPairDeepLinkForMasterAndPartner() {
        val masterUri =
            "nlpix://pair?url=https%3A%2F%2Fnossacidade.site%2Fapi%2Fv1%2Fwebhooks%2Fpix-master&token=abcdef1234567890&label=NewLauncher%20Master&role=MASTER&pix_key=master%40nossacidade.site"
        val masterResult = PairingUriParser.parse(masterUri)
        assertTrue(masterResult is PairingParseResult.Success)
        val masterCfg = (masterResult as PairingParseResult.Success).config
        assertEquals("https://nossacidade.site/api/v1/webhooks/pix-master", masterCfg.webhookUrl)
        assertEquals("abcdef1234567890", masterCfg.webhookToken)
        assertEquals("NewLauncher Master", masterCfg.label)
        assertEquals(AccountRole.MASTER, masterCfg.role)
        assertEquals("master@nossacidade.site", masterCfg.pixKey)

        val partnerUri =
            "nlpix://pair?url=https%3A%2F%2Fnossacidade.site%2Fapi%2Fv1%2Fwebhooks%2Fpix%2Ftopflix&token=tok9876543210xyz&label=TopFlix%20TV&role=PARTNER"
        val partnerResult = PairingUriParser.parse(partnerUri)
        assertTrue(partnerResult is PairingParseResult.Success)
        val partnerCfg = (partnerResult as PairingParseResult.Success).config
        assertEquals("https://nossacidade.site/api/v1/webhooks/pix/topflix", partnerCfg.webhookUrl)
        assertEquals("tok9876543210xyz", partnerCfg.webhookToken)
        assertEquals("TopFlix TV", partnerCfg.label)
        assertEquals(AccountRole.PARTNER, partnerCfg.role)
    }

    @Test
    fun parsesDirectWebhookUrlWithTokenQueryParam() {
        val directMaster = "https://nossacidade.site/api/v1/webhooks/pix-master?token=secretmastertoken1234"
        val masterRes = PairingUriParser.parse(directMaster)
        assertTrue(masterRes is PairingParseResult.Success)
        val masterCfg = (masterRes as PairingParseResult.Success).config
        assertEquals("https://nossacidade.site/api/v1/webhooks/pix-master", masterCfg.webhookUrl)
        assertEquals("secretmastertoken1234", masterCfg.webhookToken)
        assertEquals(AccountRole.MASTER, masterCfg.role)
        assertEquals("NewLauncher Master", masterCfg.label)

        val directPartner = "https://nossacidade.site/api/v1/webhooks/pix/revenda-sul?token=partnertoken987654321"
        val partnerRes = PairingUriParser.parse(directPartner)
        assertTrue(partnerRes is PairingParseResult.Success)
        val partnerCfg = (partnerRes as PairingParseResult.Success).config
        assertEquals("https://nossacidade.site/api/v1/webhooks/pix/revenda-sul", partnerCfg.webhookUrl)
        assertEquals("partnertoken987654321", partnerCfg.webhookToken)
        assertEquals(AccountRole.PARTNER, partnerCfg.role)
        assertEquals("revenda-sul", partnerCfg.label)
    }

    @Test
    fun rejectsInvalidOrIncompletePairingInputs() {
        val invalidInputs = listOf(
            "",
            "   ",
            "texto aleatorio sem url",
            "nlpix://wronghost?url=https%3A%2F%2Fnossacidade.site%2Fapi%2Fv1%2Fwebhooks%2Fpix-master&token=1234567890",
            "nlpix://pair?url=https%3A%2F%2Fnossacidade.site%2Fapi%2Fv1%2Fwebhooks%2Fpix-master",
            "nlpix://pair?url=https%3A%2F%2Fnossacidade.site%2Fapi%2Fv1%2Fwebhooks%2Fpix-master&token=short",
            "https://nossacidade.site/api/v1/webhooks/pix/topflix",
            "https://google.com/?token=abcdef1234567890",
            "ftp://nossacidade.site/api/v1/webhooks/pix-master?token=abcdef1234567890",
        )

        for (bad in invalidInputs) {
            val result = PairingUriParser.parse(bad)
            assertTrue("Entrada deveria ser rejeitada: '$bad'", result is PairingParseResult.Error)
        }
    }
}
