package run.plansays.watch

import android.content.Context
import android.util.Log
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.CancellationException
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine

private val LONGEST_ANSWER: Duration = Duration.ofSeconds(30)

// To give what is read already before the time is over
private val SPARE: Duration = Duration.ofSeconds(10)

// The time one call may take, from its first question on, as it can wait for others before. It waits for
// the answers of Health Connect, so never on the main thread
internal class Turn(length: Duration = LONGEST_ANSWER) {
    private val end by lazy { System.nanoTime() + length.toNanos() }
    private val stopped = CompletableFuture<Nothing>()

    // For reading one more run
    val hasTime get() = end - System.nanoTime() > SPARE.toNanos()

    fun stop() {
        stopped.completeExceptionally(CancellationException("Stopped"))
    }

    // Throws the error of the question itself, TimeoutException when the time is over, and
    // CancellationException after a stop
    fun <T> wait(ask: suspend () -> T): T {
        if (stopped.isDone) stopped.get()
        val answer = CompletableFuture<T>()
        ask.startCoroutine(
            Continuation(EmptyCoroutineContext) { result ->
                result.fold(answer::complete, answer::completeExceptionally)
            },
        )
        val first = CompletableFuture.anyOf(answer, stopped)
        try {
            first.get(maxOf(end - System.nanoTime(), 0), TimeUnit.NANOSECONDS)
        } catch (e: ExecutionException) {
            throw e.cause ?: e
        }
        return answer.get()
    }
}

// Does what both plugins ask, one after the other on a thread of its own: Capacitor has one for the
// methods of all plugins
internal object HealthWork {
    private val worker = Executors.newSingleThreadExecutor { Thread(it, "HealthConnect") }
    private val turns: MutableSet<Turn> = ConcurrentHashMap.newKeySet()

    // Used only on the worker
    private val pass = HealthPass()

    // What was asked so far fails at once
    fun stopAll() = turns.forEach(Turn::stop)

    // The work gives the answer, or null when the call gets it later. No call: Android ended the app
    // meanwhile
    fun start(context: Context, call: PluginCall?, work: HealthImport.() -> JSObject?) {
        val turn = Turn().also(turns::add)
        worker.execute {
            try {
                val import = HealthImport(
                    HealthReader(context, turn),
                    HealthStore(context),
                    pass,
                    Instant.now(),
                    ZoneId.systemDefault(),
                    turn::hasTime,
                )
                import.work()?.let { call?.resolve(it) }
            } catch (e: Throwable) {
                // Also an Error, or the call would get no answer. Its text could hold something of a run
                val name = e.javaClass.simpleName
                Log.w("HealthWork", "Health Connect did not work ($name)")
                call?.reject("Health Connect did not work ($name)", "failed")
            } finally {
                turns -= turn
            }
        }
    }
}
