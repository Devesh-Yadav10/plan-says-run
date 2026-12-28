package run.plansays.watch

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.time.Instant
import java.time.LocalDate
import org.json.JSONException
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class RunCheckStoreTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val preferences = app.getSharedPreferences("plansays.runChecks", Context.MODE_PRIVATE)
    private val note = File(app.filesDir, "plansays/plansays.intervals.runs.json")
    private val today = LocalDate.parse("2026-12-28")
    private val span = Span(Instant.parse("2026-12-28T10:00:00Z"), Instant.parse("2026-12-28T11:00:00Z"))

    @Before
    @After
    fun empty() {
        preferences.edit().clear().commit()
        note.delete()
    }

    @Test
    fun remembersNothingAtFirst() {
        assertEquals(CheckState(), RunCheckStore(app).read())
    }

    @Test
    fun keepsEverythingAcrossLaunches() {
        val full = CheckState(
            plan = CheckPlan(
                today,
                listOf(CheckDay(today, 5000.5, null), CheckDay(today, null, 1800.0), CheckDay(today, null, null)),
                Words("Läufe", "Dein Lauf ist da", "Wie war's?"),
                held = listOf(span),
            ),
            used = mapOf(CheckSource.INTERVALS to Slot(today, 1), CheckSource.HEALTH to Slot(today, 4)),
            notified = Notified(today, listOf(Told("i1", CheckSource.INTERVALS, span), Told("a", CheckSource.HEALTH, span))),
            pausedUntil = 1_798_455_600_000,
            hasEnded = true,
            isOffered = true,
            wasAsked = true,
            untapped = today,
        )
        for (state in listOf(full, CheckState())) {
            RunCheckStore(app).change { state }
            assertEquals(state, RunCheckStore(app).read())
        }
    }

    @Test
    fun readsAStateSavedWhenThereWasOnlyIntervals() {
        val saved = """{"plan":{"since":"2026-12-28","days":[{"date":"2026-12-28"}],$words},
            "used":{"date":"2026-12-28","index":1},"notified":{"date":"2026-12-28","ids":["i1"]},
            "pausedUntil":0,"ended":false,"offered":true,"asked":true}"""
        preferences.edit().putString("state", saved).commit()
        val state = RunCheckStore(app).read()
        assertEquals(CheckPlan(today, listOf(CheckDay(today, null, null)), Words("C", "T", "B")), state.plan)
        assertEquals(mapOf(CheckSource.INTERVALS to Slot(today, 1)), state.used)
        assertTrue(state.isRunWaiting(today, mapOf(CheckSource.INTERVALS to emptySet())))
        assertFalse(state.isRunWaiting(today, mapOf(CheckSource.INTERVALS to setOf("i1"))))
        // Also once it was saved again
        RunCheckStore(app).change { it }
        assertEquals(state, RunCheckStore(app).read())
    }

    @Test
    fun remembersNothingWhenTheSavedStateCannotBeRead() {
        for (stored in listOf("{", "{}", "[]")) {
            preferences.edit().putString("state", stored).commit()
            assertEquals(CheckState(), RunCheckStore(app).read())
        }
    }

    private val words = """"words":{"channel":"C","title":"T","body":"B"}"""

    @Test
    fun readsTheDaysOfTheApp() {
        val sent = """{"since":"2026-12-28","days":[{"date":"2026-12-28","distanceM":5000},
            {"date":"2026-12-28","movingS":1800.5}],$words}"""
        val days = listOf(CheckDay(today, 5000.0, null), CheckDay(today, null, 1800.5))
        assertEquals(CheckPlan(today, days, Words("C", "T", "B")), checkPlanOf(JSONObject(sent)))
    }

    @Test
    fun readsTheRunsOfTheAppAndDaysWithoutIntervals() {
        val sent = """{"days":[],"held":[{"start":"2026-12-28T10:00:00.000Z","end":"2026-12-28T11:00:00Z"}],$words}"""
        assertEquals(CheckPlan(null, emptyList(), Words("C", "T", "B"), listOf(span)), checkPlanOf(JSONObject(sent)))
    }

    @Test
    fun refusesDaysThatMakeNoSense() {
        for (sent in listOf(
            "{}",
            """{"since":"2026-12-28","days":[]}""",
            """{"since":"soon","days":[],$words}""",
            """{"since":"2026-12-28","days":{},$words}""",
            """{"since":"2026-12-28","days":["2026-12-28"],$words}""",
            """{"since":"2026-12-28","days":[{"date":"2026-02-30"}],$words}""",
            """{"since":"2026-12-28","days":[{"date":"+999999999-12-31"}],$words}""",
            """{"since":"-999999999-01-01","days":[],$words}""",
            """{"since":"2026-12-28","days":[{"date":"2026-12-28","distanceM":"5000"}],$words}""",
            """{"since":"2026-12-28","days":[{"date":"2026-12-28","movingS":-1}],$words}""",
            """{"since":"2026-12-28","days":[],"words":{"channel":"C","title":1,"body":"B"}}""",
            """{"days":[],"held":{},$words}""",
            """{"days":[],"held":[{"start":"2026-12-28T10:00:00Z"}],$words}""",
            """{"days":[],"held":[{"start":"soon","end":"2026-12-28T10:00:00Z"}],$words}""",
            """{"days":[],"held":[{"start":"2026-12-28T10:00:00Z","end":"+99999999-12-31T00:00:00Z"}],$words}""",
        )) assertThrows(sent, JSONException::class.java) { checkPlanOf(JSONObject(sent)) }
    }

    private fun handled(text: String): Set<String>? {
        note.parentFile!!.mkdirs()
        note.writeText(text)
        return readHandledRuns(app.filesDir)
    }

    @Test
    fun knowsNoHandledRunsBeforeTheAppNotesAny() {
        assertEquals(emptySet<String>(), readHandledRuns(app.filesDir))
        assertEquals(emptySet<String>(), handled("""{"closed":false}"""))
    }

    @Test
    fun readsTheHandledRunsOfTheAppAndLeavesItsNoteAlone() {
        val text = """{"checkedAt":"2026-12-28T10:00:00.000Z","handled":["i1",2,"i3"],"tries":{}}"""
        assertEquals(setOf("i1", "i3"), handled(text))
        assertEquals(text, note.readText())
        assertEquals(setOf("i1"), handled("""{"handled":{"i1":"2026-12-01"}}"""))
    }

    @Test
    fun cannotReadANoteThatIsDamagedOrBeingWritten() {
        for (text in listOf("", "{", """{"handled":["i1","i""", """["i1"]""")) assertNull(text, handled(text))
    }
}
