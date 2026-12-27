package run.plansays.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BackTest {
    private val asked = mutableListOf<(String?) -> Unit>()
    private var timers = mutableListOf<() -> Unit>()
    private var left = 0
    private val back = Back(
        ask = { asked += it },
        later = { ms, act ->
            assertTrue(ms <= 1000)
            timers += act
        },
        leave = { left++ },
    )

    @Test
    fun `stays when the page has done something`() {
        back.pressed()
        assertEquals(0, left)
        asked.single()("\"handled\"")
        timers.single()()
        assertEquals(0, left)
    }

    @Test
    fun `leaves the app once when the page says so`() {
        back.pressed()
        asked.single()("\"leave\"")
        timers.single()()
        assertEquals(1, left)
    }

    @Test
    fun `leaves when the page has no answer to give`() {
        back.pressed()
        asked.single()("null")
        assertEquals(1, left)
    }

    @Test
    fun `leaves once when the page does not answer in time`() {
        back.pressed()
        timers.single()()
        assertEquals(1, left)
        asked.single()("\"handled\"")
        asked.single()("\"leave\"")
        assertEquals(1, left)
    }

    @Test
    fun `asks once while it waits for the answer, then again`() {
        back.pressed()
        back.pressed()
        assertEquals(1, asked.size)
        asked[0]("\"handled\"")
        back.pressed()
        assertEquals(2, asked.size)
        // The time of the first press is no longer the limit
        timers[0]()
        assertEquals(0, left)
        timers[1]()
        assertEquals(1, left)
    }

    @Test
    fun `the page does nothing more once the time is over`() {
        assertTrue(backScript(now = 5_000).contains("Date.now() > 5500"))
    }
}
