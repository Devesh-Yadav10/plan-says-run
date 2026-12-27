package run.plansays.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import run.plansays.watch.SignIn.Answer

private const val SCHEME = "run.plansays.app"
private const val CALLBACK = "run.plansays.app://connected?state=s&code=secret%2Bcode"

class SignInTest {
    private val signIn = SignIn()
    private val answers = mutableListOf<String>()
    private var opened = 0

    private fun start(open: () -> Unit = { opened++ }) = signIn.start(SCHEME, open) { answers += text(it) }

    private fun text(answer: Answer) = when (answer) {
        is Answer.Returned -> answer.url
        Answer.Cancelled -> "cancelled"
        is Answer.Failed -> "failed: ${answer.message}"
    }

    @Test
    fun `takes only web addresses with a host`() {
        for (url in listOf(
            "https://run.example.com/authorize?state=s&redirect_uri=run.plansays.app%3A%2F%2Fconnected",
            "http://192.168.1.4:8080/authorize",
            "https://[fd00::1]:8443/authorize",
            "https://my_nas.example.com/authorize",
            "HTTPS://example.com/connect",
        )) assertTrue(url, isWebAddress(url))
        for (url in listOf(
            "file:///etc/hosts",
            "ftp://example.com/connect",
            "javascript:alert(1)",
            "https:///connect",
            "https://:8443/connect",
            "example.com/connect",
            "intent://example.com#Intent;scheme=https;end",
            "",
        )) assertFalse(url, isWebAddress(url))
    }

    @Test
    fun `answers with the whole address the browser came back to`() {
        start()
        assertEquals(1, opened)
        signIn.paused()
        assertEquals(emptyList<String>(), answers)
        signIn.returned(CALLBACK)
        signIn.resumed()
        assertEquals(listOf(CALLBACK), answers)
    }

    @Test
    fun `coming back without an address is a cancel`() {
        start()
        signIn.paused()
        signIn.resumed()
        assertEquals(listOf("cancelled"), answers)
    }

    @Test
    fun `a resume before the browser has opened is no cancel`() {
        start()
        signIn.resumed()
        assertEquals(emptyList<String>(), answers)
        signIn.paused()
        signIn.returned(CALLBACK)
        assertEquals(listOf(CALLBACK), answers)
    }

    @Test
    fun `an address with another scheme is not the answer`() {
        start()
        signIn.paused()
        signIn.returned("https://example.com/connected?code=x")
        signIn.returned("run.plansays.apps://connected?code=x")
        assertEquals(emptyList<String>(), answers)
        signIn.resumed()
        assertEquals(listOf("cancelled"), answers)
    }

    @Test
    fun `the scheme may have capitals`() {
        signIn.start("Run.Plansays.App", { }) { answers += text(it) }
        signIn.returned(CALLBACK)
        assertEquals(listOf(CALLBACK), answers)
    }

    @Test
    fun `a second sign-in fails while one is open, and the first goes on`() {
        start()
        signIn.paused()
        start()
        assertEquals(1, opened)
        assertEquals(listOf("failed: A sign-in is already open"), answers)
        signIn.returned(CALLBACK)
        assertEquals(CALLBACK, answers.last())
    }

    @Test
    fun `nothing happens when nobody waits`() {
        signIn.returned(CALLBACK)
        signIn.ended(2)
        signIn.paused()
        signIn.resumed()
        assertEquals(emptyList<String>(), answers)
    }

    @Test
    fun `an address that comes twice, or after a cancel, is answered once`() {
        start()
        signIn.paused()
        signIn.returned(CALLBACK)
        signIn.returned(CALLBACK)
        assertEquals(1, answers.size)
        start()
        signIn.paused()
        signIn.resumed()
        signIn.returned(CALLBACK)
        assertEquals(listOf(CALLBACK, "cancelled"), answers)
    }

    @Test
    fun `fails when no browser opens, naming only the kind of error`() {
        start { throw IllegalStateException("No activity for https://example.com?state=secret") }
        assertEquals(listOf("failed: The sign-in page could not open (IllegalStateException)"), answers)
        start()
        assertEquals(1, opened)
    }

    @Test
    fun `fails when the browser gives up`() {
        start()
        signIn.paused()
        signIn.ended(2)
        signIn.resumed()
        assertEquals(listOf("failed: The sign-in did not finish (result 2)"), answers)
    }

    @Test
    fun `can start again from the answer`() {
        signIn.start(SCHEME, { }) { start() }
        signIn.returned(CALLBACK)
        assertEquals(1, opened)
        assertEquals(emptyList<String>(), answers)
    }
}
