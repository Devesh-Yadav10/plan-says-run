package run.plansays.watch

import java.io.IOException
import java.time.Duration
import java.util.concurrent.CancellationException
import java.util.concurrent.TimeoutException
import kotlin.concurrent.thread
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class TurnTest {
    private val turn = Turn(Duration.ofSeconds(20))
    private suspend fun never(): String = suspendCoroutine { }

    @Test
    fun `gives the answer that comes at once or from another thread`() {
        assertEquals("a", turn.wait { "a" })
        assertEquals("b", turn.wait { suspendCoroutine { thread { it.resume("b") } } })
    }

    @Test
    fun `throws the error itself`() {
        val error = IOException("no")
        assertEquals(error, assertThrows(IOException::class.java) { turn.wait<String> { throw error } })
    }

    @Test
    fun `ends when the time is over, also for what comes after`() {
        val short = Turn(Duration.ofMillis(50))
        assertThrows(TimeoutException::class.java) { short.wait { never() } }
        assertThrows(TimeoutException::class.java) { short.wait { never() } }
    }

    @Test
    fun `its time begins with the first question, not when it was made`() {
        val queued = Turn(Duration.ofMillis(200))
        Thread.sleep(300)
        assertEquals("a", queued.wait { suspendCoroutine { thread { it.resume("a") } } })
    }

    @Test
    fun `a stop reaches one that hasn't begun`() {
        turn.stop()
        assertThrows(CancellationException::class.java) { turn.wait { "a" } }
    }

    @Test
    fun `a stop ends what waits and what comes after`() {
        thread {
            Thread.sleep(50)
            turn.stop()
        }
        assertThrows(CancellationException::class.java) { turn.wait { never() } }
        assertThrows(CancellationException::class.java) { turn.wait { "a" } }
    }

    @Test
    fun `has time for more reading only while a good part is left`() {
        assertTrue(turn.hasTime)
        assertFalse(Turn(Duration.ofSeconds(9)).hasTime)
    }
}
