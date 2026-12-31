package run.plansays.watch

import android.content.ActivityNotFoundException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OpenLinkTest {
    @Test
    fun `takes openGym and web links`() {
        for (url in listOf("opengym://home", "opengym://r#1.d.fY2x-CsI_wF", "https://opengym.ch")) {
            assertEquals(url, openableLink(url))
        }
    }

    // Android matches a scheme only in small letters
    @Test
    fun `takes a scheme in capitals and writes it small`() {
        assertEquals("opengym://Home", openableLink("OPENGYM://Home"))
        assertEquals("https://opengym.ch", openableLink("HTTPS://opengym.ch"))
    }

    @Test
    fun `refuses any other link`() {
        val refused = listOf(
            "tel:1", "javascript:x", "intent://home#Intent;scheme=opengym;end", "http://opengym.ch",
            "opengym.ch", "opengym", "", null,
        )
        for (url in refused) assertNull(url, openableLink(url))
    }

    @Test
    fun `says whether something on the phone opened it`() {
        assertTrue(isOpened {})
        assertFalse(isOpened { throw ActivityNotFoundException() })
    }
}
