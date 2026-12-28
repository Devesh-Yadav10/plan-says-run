package run.plansays.watch

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.time.Instant
import java.time.LocalDate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class HealthStoreTest {
    private val context = InstrumentationRegistry.getInstrumentation().targetContext
    private val preferences = context.getSharedPreferences("plansays.health", Context.MODE_PRIVATE)
    private val noon = Instant.parse("2026-12-28T11:00:00Z")

    @Before
    @After
    fun empty() {
        preferences.edit().clear().commit()
    }

    @Test
    fun keepsEverythingForTheNextStart() {
        val state = HealthState(
            since = LocalDate.parse("2026-12-28"),
            token = "t",
            lastPass = noon,
            held = mapOf("h" to noon),
            recent = mapOf("r" to GivenRun(noon, setOf(RunPart.DISTANCE, RunPart.LAPS)), "s" to GivenRun(noon, emptySet())),
            handled = setOf("a", "b"),
            failed = mapOf("f" to noon),
            open = mapOf("o" to OpenSession(noon, 3)),
            mustRevoke = true,
            past = true,
        )
        HealthStore(context).change { state }
        assertEquals(state, HealthStore(context).read())
        HealthStore(context).change(HealthState::disconnected)
        assertEquals(HealthState(recent = state.recent, handled = state.handled, mustRevoke = true), HealthStore(context).read())
    }

    @Test
    fun readsAStateFromBeforeFailedReadsWereKept() {
        val old = """{"since":"2026-12-28","held":{},"recent":{},"handled":["a"],"open":{},"mustRevoke":false}"""
        preferences.edit().putString("state", old).commit()
        assertEquals(HealthState(since = LocalDate.parse("2026-12-28"), handled = setOf("a")), HealthStore(context).read())
    }

    @Test
    fun startsAnewWhenTheSavedStateMakesNoSense() {
        val broken = listOf(
            "no json",
            "{}",
            """{"since":"soon","held":{},"recent":{},"handled":[],"open":{},"mustRevoke":false}""",
            """{"held":{"a":"b"},"recent":{},"handled":[],"open":{},"mustRevoke":false}""",
        )
        for (text in broken) {
            preferences.edit().putString("state", text).commit()
            assertEquals(HealthState(), HealthStore(context).read())
        }
    }

    @Test
    fun readsAStateSavedBeforePastRunsWereThere() {
        val text = """{"since":"2026-12-28","held":{},"recent":{},"handled":["a"],"open":{},"mustRevoke":false}"""
        preferences.edit().putString("state", text).commit()
        assertEquals(HealthState(since = LocalDate.parse("2026-12-28"), handled = setOf("a")), HealthStore(context).read())
    }
}
