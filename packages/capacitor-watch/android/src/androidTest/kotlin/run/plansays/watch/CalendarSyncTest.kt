package run.plansays.watch

import android.content.ContentUris
import android.content.Context
import android.content.OperationApplicationException
import android.database.ContentObserver
import android.net.Uri
import android.provider.CalendarContract
import android.provider.CalendarContract.Attendees
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Events
import android.provider.CalendarContract.Reminders
import androidx.test.ext.junit.runners.AndroidJUnit4
import java.time.LocalDate
import java.util.TimeZone
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

private const val MARK = "run.plansays.app"
private const val OURS = "Plan Says Run"
private const val HOUR_MS = 3_600_000L

// Against the calendar provider of the phone
@RunWith(AndroidJUnit4::class)
class CalendarSyncTest {
    private val phone = CalendarTestPhone()
    private val zone = TimeZone.getDefault()

    private val easy = WantedEvent("p/1", "Easy run", "8 km", WantedTime.Day("2027-03-01"))
    private val tempo = WantedEvent("p/2", "Tempo run", null, WantedTime.Local("2027-03-02", "18:00", 3600))
    private val done = WantedEvent("p/3", "Long run", null, WantedTime.Exact("2027-03-03T07:00:00Z", "2027-03-03T09:00:00Z"))

    private fun replaceAll(vararg events: WantedEvent) = CalendarSync(phone.app).replaceAll(events.toList())
    private fun remove() = CalendarSync(phone.app).remove()

    private fun codeOf(context: Context = phone.app, work: CalendarSync.() -> Unit): String =
        assertThrows(CalendarFailure::class.java) { CalendarSync(context).work() }.code

    private val calendar get() = phone.own.single().id
    private val events get() = phone.events(calendar)
    private val titles get() = events.map { it.title }

    @Before
    fun prepare() = phone.prepare()

    @After
    fun empty() {
        TimeZone.setDefault(zone)
        phone.empty()
    }

    @Test
    fun makesACalendarOfItsOwn() {
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"))
        replaceAll(easy, tempo, done)
        with(phone.own.single()) {
            assertEquals(CalendarContract.ACCOUNT_TYPE_LOCAL, getAsString(Calendars.ACCOUNT_TYPE))
            assertEquals(OURS, getAsString(Calendars.CALENDAR_DISPLAY_NAME))
            assertEquals(OURS, getAsString(Calendars.NAME))
            assertEquals(OURS, getAsString(Calendars.OWNER_ACCOUNT))
            assertEquals(MARK, getAsString(Calendars.CAL_SYNC1))
            assertEquals(Calendars.CAL_ACCESS_OWNER, getAsInteger(Calendars.CALENDAR_ACCESS_LEVEL))
            assertEquals(0xFFEC8350.toInt(), getAsInteger(Calendars.CALENDAR_COLOR))
            assertEquals(1, getAsInteger(Calendars.VISIBLE))
            assertEquals(1, getAsInteger(Calendars.SYNC_EVENTS))
            assertEquals("Europe/Berlin", getAsString(Calendars.CALENDAR_TIME_ZONE))
        }
        val written = events.map { row ->
            listOf(
                Events.SYNC_DATA1, Events.TITLE, Events.DESCRIPTION, Events.DTSTART, Events.DTEND, Events.ALL_DAY,
                Events.EVENT_TIMEZONE, Events.AVAILABILITY, Events.STATUS,
            ).joinToString { row.getAsString(it) }
        }
        val rest = "${Events.AVAILABILITY_FREE}, ${Events.STATUS_CONFIRMED}"
        assertEquals(
            listOf(
                "p/1, Easy run, 8 km, 1803859200000, 1803945600000, 1, UTC, $rest",
                "p/2, Tempo run, , 1804006800000, 1804010400000, 0, Europe/Berlin, $rest",
                "p/3, Long run, , 1804057200000, 1804064400000, 0, Europe/Berlin, $rest",
            ),
            written,
        )
        for (event in events.map { it.id }) {
            assertEquals(0, phone.rows(Reminders.CONTENT_URI, "event_id = $event").size)
            assertEquals(0, phone.rows(Attendees.CONTENT_URI, "event_id = $event").size)
        }
    }

    @Test
    fun anUpdateWithoutChangesWritesNothing() {
        replaceAll(easy, tempo, done)
        val before = events
        val writes = Semaphore(0)
        val observer = object : ContentObserver(null) {
            override fun onChange(selfChange: Boolean) = writes.release()
        }
        phone.resolver.registerContentObserver(CalendarContract.CONTENT_URI, true, observer)
        try {
            // Android can still tell of the writes before
            while (writes.tryAcquire(2, TimeUnit.SECONDS)) Unit
            replaceAll(easy, tempo, done)
            assertFalse(writes.tryAcquire(2, TimeUnit.SECONDS))
            assertEquals(before, events)
            replaceAll(easy, tempo)
            assertTrue(writes.tryAcquire(10, TimeUnit.SECONDS))
        } finally {
            phone.resolver.unregisterContentObserver(observer)
        }
    }

    @Test
    fun followsAChangeAMoveAndAnEntryThatIsGone() {
        replaceAll(easy, tempo, done)
        val ids = events.map { it.id }
        replaceAll(easy.copy(title = "Rest"), tempo.copy(time = WantedTime.Day("2027-03-05")))
        assertEquals(ids.take(2), events.map { it.id })
        assertEquals(listOf("Rest", "Tempo run"), titles)
        assertEquals(LocalDate.parse("2027-03-05").toEpochDay() * 24 * HOUR_MS, events[1].getAsLong(Events.DTSTART))
        assertEquals(1, events[1].getAsInteger(Events.ALL_DAY))
        replaceAll()
        assertEquals(emptyList<String>(), titles)
    }

    @Test
    fun putsBackWhatTheRunnerChangedOrDeleted() {
        replaceAll(easy, tempo, done)
        val (first, second, third) = events.map { it.id }
        phone.change(first, Events.TITLE to "Mine", Events.DESCRIPTION to null)
        phone.change(second, Events.STATUS to Events.STATUS_CANCELED)
        phone.delete(Events.CONTENT_URI, third)
        replaceAll(easy, tempo, done)
        assertEquals(listOf("Easy run", "Tempo run", "Long run"), titles)
        assertEquals("8 km", events[0].getAsString(Events.DESCRIPTION))
        assertEquals(Events.STATUS_CONFIRMED, events[1].getAsInteger(Events.STATUS))
        assertEquals(listOf(first, second), events.take(2).map { it.id })
    }

    // Every day from its start on, the second day with another title, or all from the second day on
    private fun repeat(event: Long, vararg more: Pair<String, Any?>) {
        val start = events.single { it.id == event }.getAsLong(Events.DTSTART)
        phone.change(event, Events.RRULE to "FREQ=DAILY;COUNT=5", Events.DURATION to "PT1H", Events.DTEND to null)
        phone.insert(
            ContentUris.withAppendedId(Events.CONTENT_EXCEPTION_URI, event),
            Events.ORIGINAL_INSTANCE_TIME to start + 24 * HOUR_MS,
            Events.TITLE to "Second day",
            *more,
        )
        assertEquals(setOf("Tempo run", "Second day"), titles.toSet())
    }

    @Test
    fun makesOneOfAnEventTheRunnerMadeRepeat() {
        replaceAll(tempo)
        repeat(events.single().id)
        replaceAll(tempo)
        assertEquals("Tempo run", titles.single())
        assertNull(events.single().getAsString(Events.RRULE))
    }

    // Android copies our mark to the second half
    @Test
    fun makesOneOfARepeatingEventTheRunnerSplit() {
        replaceAll(tempo)
        repeat(events.single().id, Events.RRULE to "FREQ=DAILY;COUNT=4")
        assertEquals(listOf("p/2", "p/2"), events.map { it.getAsString(Events.SYNC_DATA1) })
        replaceAll(tempo)
        assertEquals("Tempo run", titles.single())
        assertNull(events.single().getAsString(Events.RRULE))
    }

    private fun update(event: Long, to: WantedEvent) = CalendarStore(phone.resolver).apply(
        calendar,
        CalendarChanges(emptyMap(), mapOf(event to rowOf(to, zone.toZoneId())), emptySet(), holdsOthers = false),
    )

    @Test
    fun changesNoEventThatTheRunnerMadeRepeatMeanwhile() {
        replaceAll(tempo)
        val event = events.single().id
        repeat(event)
        val before = events
        assertThrows(OperationApplicationException::class.java) { update(event, easy) }
        assertEquals(before, events)
    }

    @Test
    fun keepsItsWordsOutOfTheLogWhenAnEventIsGoneMeanwhile() {
        replaceAll(tempo)
        val event = events.single().id
        phone.delete(Events.CONTENT_URI, event)
        // Not in the log of an earlier run
        val word = "Secret${System.nanoTime()}"
        assertThrows(OperationApplicationException::class.java) { update(event, easy.copy(title = word, notes = word)) }
        assertFalse(phone.log().contains(word))
    }

    @Test
    fun removesAChangedOccurrenceThatOutlivedTheRepeating() {
        replaceAll(tempo)
        val event = events.single()
        repeat(event.id)
        phone.change(event.id, Events.RRULE to null, Events.DURATION to null, Events.DTEND to event.getAsLong(Events.DTEND))
        assertEquals(2, events.size)
        replaceAll(tempo)
        assertEquals(event.id, events.single().id)
    }

    @Test
    fun keepsAReminderTheRunnerAdded() {
        replaceAll(tempo)
        val event = events.single().id
        phone.insert(
            Reminders.CONTENT_URI,
            Reminders.EVENT_ID to event,
            Reminders.MINUTES to 30,
            Reminders.METHOD to Reminders.METHOD_ALERT,
        )
        replaceAll(tempo.copy(title = "Hills"))
        assertEquals("Hills", titles.single())
        assertEquals(1, phone.rows(Reminders.CONTENT_URI, "event_id = $event").size)
    }

    @Test
    fun followsTheClockOfThePhone() {
        fun starts() = events.map { it.getAsLong(Events.DTSTART) }
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Berlin"))
        replaceAll(easy, tempo)
        val (day, evening) = starts()
        TimeZone.setDefault(TimeZone.getTimeZone("America/New_York"))
        replaceAll(easy, tempo)
        assertEquals(listOf(day, evening + 6 * HOUR_MS), starts())
        assertEquals(listOf("UTC", "America/New_York"), events.map { it.getAsString(Events.EVENT_TIMEZONE) })
    }

    @Test
    fun isGoneWhenTheRunnerDeletedIt() {
        replaceAll(easy)
        phone.delete(Calendars.CONTENT_URI, calendar)
        assertEquals("calendarGone", codeOf { replaceAll(listOf(easy)) })
        assertEquals(0, phone.own.size)
        remove()
        replaceAll(easy)
        assertEquals(listOf("Easy run"), titles)
    }

    @Test
    fun makesNoCalendarForNothing() {
        replaceAll()
        assertEquals(0, phone.own.size)
    }

    @Test
    fun takesOverItsCalendarAfterAReinstall() {
        replaceAll(easy, tempo)
        val before = events.map { it.id }
        phone.preferences.edit().clear().commit()
        replaceAll(easy, tempo)
        assertEquals(before, events.map { it.id })
    }

    @Test
    fun neverTouchesACalendarWithTheStoredId() {
        val theirs = phone.makeCalendar()
        phone.makeEvent(theirs)
        val before = phone.events(theirs)
        phone.preferences.edit().putLong("id", theirs).commit()
        assertEquals("calendarGone", codeOf { replaceAll(listOf(easy)) })
        remove()
        assertEquals(before, phone.events(theirs))
        assertFalse(phone.preferences.contains("id"))
    }

    @Test
    fun leavesACalendarOfAnotherAppWithOurName() {
        val theirs = phone.makeCalendar(OURS)
        phone.makeEvent(theirs)
        val before = phone.events(theirs)
        replaceAll(easy)
        val ours = phone.own.map { it.id }.single { it != theirs }
        assertEquals(1, phone.events(ours).size)
        remove()
        assertEquals(theirs, calendar)
        assertEquals(before, events)
    }

    @Test
    fun writesNothingWhenTheCalendarIsNoLongerOurs() {
        val theirs = phone.makeCalendar()
        val event = phone.makeEvent(theirs)
        val before = phone.events(theirs)
        val store = CalendarStore(phone.resolver)
        val row = rowOf(easy, zone.toZoneId())
        for (changes in listOf(
            CalendarChanges(mapOf("p/1" to row), emptyMap(), emptySet(), holdsOthers = false),
            CalendarChanges(emptyMap(), mapOf(event to row), emptySet(), holdsOthers = false),
            CalendarChanges(emptyMap(), emptyMap(), setOf(event), holdsOthers = false),
        )) {
            assertThrows(OperationApplicationException::class.java) { store.apply(theirs, changes) }
        }
        assertThrows(OperationApplicationException::class.java) { store.removeCalendar(theirs, setOf(event)) }
        assertEquals(before, phone.events(theirs))
    }

    @Test
    fun removesTheCalendar() {
        replaceAll(easy, tempo)
        remove()
        assertEquals(0, phone.own.size)
        assertFalse(phone.preferences.contains("id"))
        replaceAll(easy)
        replaceAll()
        remove()
        assertEquals(0, phone.own.size)
    }

    @Test
    fun leavesTheRunnersEventsWhenItIsTurnedOff() {
        replaceAll(easy, tempo)
        val before = calendar
        phone.makeEvent(before)
        // A copy made in a calendar app
        phone.makeEvent(before, "Easy run")
        val theirs = events.takeLast(2)
        replaceAll(easy)
        assertEquals(listOf("Easy run", "Dentist", "Easy run"), titles)
        remove()
        assertEquals(theirs, events)
        replaceAll(easy)
        assertEquals(before, calendar)
        assertEquals(theirs, events.take(2))
        assertEquals(3, events.size)
    }

    @Test
    fun keepsTheCalendarWhenAnEventCameIntoItMeanwhile() {
        replaceAll(easy)
        val own = events.mapTo(mutableSetOf()) { it.id }
        phone.makeEvent(calendar)
        assertThrows(OperationApplicationException::class.java) { CalendarStore(phone.resolver).removeCalendar(calendar, own) }
        assertEquals(listOf("Easy run", "Dentist"), titles)
    }

    @Test
    fun emptiesASecondCalendarOfItsOwn() {
        replaceAll(easy)
        val first = calendar
        val (second, shared) = List(2) {
            phone.makeCalendar(OURS, MARK).also { phone.mark(phone.makeEvent(it, "Old"), "p/1") }
        }
        phone.makeEvent(shared)
        replaceAll(easy)
        assertEquals(listOf(first, shared), phone.own.map { it.id })
        assertNotEquals(first, second)
        assertEquals(listOf("Easy run"), phone.events(first).map { it.title })
        assertEquals(listOf("Dentist"), phone.events(shared).map { it.title })
    }

    @Test
    fun writesAPlanOfSixHundredSessions() {
        val day = LocalDate.parse("2027-01-01")
        val plan = List(600) {
            WantedEvent("p/$it", "Run $it", "ő".repeat(2000), WantedTime.Day("${day.plusDays(it.toLong())}"))
        }
        replaceAll(*plan.toTypedArray())
        assertEquals(plan.map { it.title }, titles)
        val before = events.map { it.id }
        replaceAll(*plan.map { it.copy(title = "New") }.toTypedArray())
        assertEquals(before, events.map { it.id })
        assertEquals(setOf("New"), titles.toSet())
        remove()
        assertEquals(0, phone.own.size)
    }

    @Test
    fun oneBadEventChangesNothing() {
        replaceAll(easy)
        val before = events
        val bad = tempo.copy(time = WantedTime.Day("secret"))
        val failure = assertThrows(CalendarFailure::class.java) { replaceAll(tempo, bad.copy(id = "p/9")) }
        assertEquals("invalidEvent", failure.code)
        assertEquals("Event 1: not YYYY-MM-DD", failure.message)
        assertEquals("invalidEvent", codeOf { replaceAll(listOf(tempo, tempo)) })
        assertEquals(before, events)
    }

    @Test
    fun waitsWhenThePhoneHidesTheCalendars() {
        replaceAll(easy)
        phone.whileHidden {
            assertEquals(0, phone.own.size)
            assertEquals("notAuthorized", codeOf { remove() })
            assertEquals("notAuthorized", codeOf { replaceAll(listOf(easy)) })
        }
        assertEquals(1, events.size)
        remove()
        assertEquals(0, phone.own.size)
    }

    @Test
    fun withoutAccessItWaitsForIt() {
        assertEquals("notAuthorized", codeOf(phone.withoutAccess) { replaceAll(listOf(easy)) })
        CalendarSync(phone.withoutAccess).remove()
        replaceAll(easy)
        assertEquals("notAuthorized", codeOf(phone.withoutAccess) { remove() })
        assertEquals(1, events.size)
        remove()
        assertEquals(0, phone.own.size)
    }
}
