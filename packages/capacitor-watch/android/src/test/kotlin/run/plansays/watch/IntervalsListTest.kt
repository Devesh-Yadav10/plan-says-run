package run.plansays.watch

import java.io.ByteArrayInputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset.UTC
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private val NOW = Instant.parse("2026-12-28T12:00:00Z")

class IntervalsListTest {
    private class Connection(
        address: URL,
        private val status: Int,
        private val body: InputStream,
        private val retryAfter: String?,
    ) : HttpURLConnection(address) {
        // getRequestProperty never tells of Authorization
        val sent = mutableMapOf<String, String>()
        @Volatile var isClosed = false
        var onPrepared = {}
        var isSent = false
        override fun setRequestProperty(key: String, value: String) {
            sent[key] = value
            onPrepared()
        }
        override fun getResponseCode(): Int {
            isSent = true
            return status
        }
        override fun getHeaderField(name: String) = if (name == "Retry-After") retryAfter else null
        override fun getInputStream() = body
        override fun connect() = Unit
        override fun usingProxy() = false
        override fun disconnect() {
            isClosed = true
        }
    }

    private val opened = mutableListOf<Connection>()
    private val entry = ListedActivity(
        id = "i1", source = "COROS", type = "Run", start = "2026-12-28T10:00:00Z", elapsedS = 1800.0, distanceM = 6000.0,
    )

    private fun list(
        access: Access = Access("token", "abc"),
        status: Int = 200,
        body: InputStream = ByteArrayInputStream("[]".toByteArray()),
        retryAfter: String? = null,
        read: (String) -> List<ListedActivity> = { listOf(entry) },
    ) = IntervalsList(access, LocalDate.parse("2026-12-01"), UTC, { Connection(it, status, body, retryAfter).also(opened::add) }, read, { NOW })

    private fun IntervalsList.ask() = ask(LocalDate.parse("2026-12-27"), LocalDate.parse("2026-12-29")) { emptySet() }

    @Test
    fun `asks for the runs of these days, and for no more of them than it needs`() {
        assertEquals(Answer.Runs(listOf(finishedRun(entry, UTC)!!)), list { listOf(entry, entry.copy(type = "Ride")) }.ask())
        val request = opened.single()
        assertEquals(
            "https://intervals.icu/api/v1/athlete/0/activities?oldest=2026-12-27&newest=2026-12-29" +
                "&fields=id,start_date_local,start_date,type,source,elapsed_time,moving_time,distance,analyzed",
            request.url.toString(),
        )
        assertEquals("GET", request.requestMethod)
        assertFalse(request.instanceFollowRedirects)
        assertFalse(request.useCaches)
        assertEquals(20_000, request.connectTimeout)
        assertEquals(20_000, request.readTimeout)
        assertTrue(request.isClosed)
    }

    @Test
    fun `signs in with the token or the key as the app does`() {
        list(Access("token", "abc")).ask()
        list(Access("key", "abc")).ask()
        assertEquals(listOf("Bearer abc", "Basic QVBJX0tFWTphYmM="), opened.map { it.sent["Authorization"] })
    }

    @Test
    fun `says how long to wait when intervals icu is busy`() {
        assertEquals(Answer.Busy(NOW.plusSeconds(60)), list(status = 429, retryAfter = "60").ask())
        assertEquals(Answer.Busy(NOW.plusSeconds(900)), list(status = 429).ask())
    }

    @Test
    fun `tells a refusal from a failure`() {
        for (status in listOf(401, 403)) assertEquals(Answer.Refused, list(status = status).ask())
        for (status in listOf(204, 301, 302, 307, 400, 404, 500, 503)) {
            assertEquals("$status", Answer.Failed, list(status = status).ask())
        }
    }

    @Test
    fun `takes an answer of a megabyte at most`() {
        var length = 0
        val read = { text: String -> emptyList<ListedActivity>().also { length = text.length } }
        val most = 1024 * 1024
        assertEquals(Answer.Runs(emptyList()), list(body = ByteArrayInputStream(ByteArray(most) { 32 }), read = read).ask())
        assertEquals(most, length)
        assertEquals(Answer.Failed, list(body = ByteArrayInputStream(ByteArray(most + 1) { 32 }), read = read).ask())
    }

    @Test
    fun `fails when the connection breaks or the answer makes no sense`() {
        val broken = object : InputStream() {
            override fun read(): Int = throw IOException("secret")
        }
        assertEquals(Answer.Failed, list(body = broken).ask())
        assertEquals(Answer.Failed, list(read = { throw IllegalArgumentException("secret") }).ask())
        assertTrue(opened.all { it.isClosed })
    }

    @Test
    fun `sends nothing once stopped`() {
        val list = list()
        list.stop()
        assertEquals(Answer.Failed, list.ask())
        assertEquals(0, opened.size)
    }

    // Closing a connection that isn't open yet does nothing
    @Test
    fun `sends nothing when stopped while the request is prepared`() {
        lateinit var list: IntervalsList
        val connection = Connection(URL("https://intervals.icu"), 200, ByteArrayInputStream("[]".toByteArray()), null)
        connection.onPrepared = { list.stop() }
        list = IntervalsList(Access("token", "abc"), LocalDate.parse("2026-12-01"), UTC, { connection }, { listOf(entry) }, { NOW })
        assertEquals(Answer.Failed, list.ask())
        assertFalse(connection.isSent)
    }

    @Test(timeout = 5000)
    fun `ends the request under way when stopped`() {
        lateinit var list: IntervalsList
        val waiting = object : InputStream() {
            override fun read(): Int {
                list.stop()
                while (!opened.single().isClosed) Thread.sleep(1)
                throw IOException("closed")
            }
        }
        list = list(body = waiting)
        assertEquals(Answer.Failed, list.ask())
    }

    @Test
    fun `never shows the access in a text`() {
        assertFalse(Access("token", "secret").toString().contains("secret"))
        assertNull(accessOf("token", ""))
        assertNull(accessOf("other", "abc"))
        assertNull(accessOf(null, "abc"))
        assertEquals("Bearer abc", accessOf("token", "abc")?.authorization)
    }
}
