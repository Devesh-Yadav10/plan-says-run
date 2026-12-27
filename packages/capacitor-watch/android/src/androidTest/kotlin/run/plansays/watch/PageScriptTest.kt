package run.plansays.watch

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PageScriptTest {
    private val area = SafeArea(24f, 48.5f)

    private fun script(languages: List<String> = listOf("en-US"), chosen: String? = null, fontScale: Float = 1f) =
        startScript(languages, chosen, fontScale, area)

    private fun phone(script: String): JSONObject {
        val value = script.substringAfter("window.plansaysPhone = ").substringBefore(";\n")
        return JSONObject(value)
    }

    @Test
    fun tellsThePageTheLanguagesOfThePhoneInOrderAndTheChosenOne() {
        val phone = phone(script(listOf("de-DE", "hu-HU", "en-GB"), "hu"))
        assertEquals(JSONArray(listOf("de-DE", "hu-HU", "en-GB")), phone.getJSONArray("languages"))
        assertEquals("hu", phone.getString("chosen"))
        assertFalse(phone(script()).has("chosen"))
    }

    @Test
    fun tellsThePageTheTextSize() {
        assertTrue(script(fontScale = 1.3f).contains("\"fontScale\":1.3}"))
    }

    @Test
    fun aValueCannotEndTheScriptOrRunAsCode() {
        val nasty = "\"};alert(1);//</script><!--\\\n\u2028"
        val script = script(listOf(nasty), nasty)
        assertFalse(script.contains("<"))
        assertFalse(script.contains("\u2028"))
        assertEquals(nasty, phone(script).getString("chosen"))
        assertEquals(nasty, phone(script).getJSONArray("languages").getString(0))
    }

    @Test
    fun setsTheSafeArea() {
        assertTrue(script().contains("setProperty('--safe-top', '24.0px')"))
        assertTrue(script().contains("setProperty('--safe-bottom', '48.5px')"))
    }

    @Test
    fun aChangeWhileThePageIsOpenLeavesItsLanguages() {
        val change = changeScript(1.3f, area)
        assertFalse(change.contains("languages"))
        assertTrue(change.contains("fontScale = 1.3;"))
        assertTrue(change.contains("setProperty('--safe-bottom', '48.5px')"))
    }
}
