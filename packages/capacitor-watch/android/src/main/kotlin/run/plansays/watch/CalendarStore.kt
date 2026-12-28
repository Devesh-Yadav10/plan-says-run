package run.plansays.watch

import android.content.ContentProviderOperation
import android.content.ContentResolver
import android.content.ContentUris
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.provider.CalendarContract
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Events
import java.time.ZoneId

private const val NAME = "Plan Says Run"
private const val MARK = "run.plansays.app"

// A calendar app can't write these columns. Android copies the entry only when the runner changes a
// repeating event from one day on: the new event for the days after has it too
private const val MARK_COLUMN = Calendars.CAL_SYNC1
private const val ENTRY = Events.SYNC_DATA1

// Another app can make a calendar with our name, so the mark counts too
private const val IS_OURS = "${Calendars.ACCOUNT_TYPE} = '${CalendarContract.ACCOUNT_TYPE_LOCAL}' AND " +
    "${Calendars.ACCOUNT_NAME} = '$NAME' AND $MARK_COLUMN = '$MARK'"

private const val COLOUR = 0xFFEC8350.toInt() // The orange of the logo

// Android takes about 1 MB at once from an app
private const val BATCH = 50

// Empty in an event that takes place once
private val REPEATING = listOf(Events.RRULE, Events.RDATE, Events.DURATION, Events.EXRULE, Events.EXDATE)
private val IS_PLAIN = REPEATING.joinToString(" AND ") { "($it IS NULL OR $it = '')" }

private val EVENT_COLUMNS = arrayOf(
    Events._ID, ENTRY, Events.ORIGINAL_ID, Events.TITLE, Events.DESCRIPTION, Events.DTSTART, Events.DTEND,
    Events.ALL_DAY, Events.EVENT_TIMEZONE, Events.AVAILABILITY, Events.STATUS, *REPEATING.toTypedArray(),
)

// Every read and write of Android's calendars. Android doesn't limit a write to our account, so each one
// names the calendar and the mark itself. SecurityException goes through
internal class CalendarStore(private val resolver: ContentResolver) {
    private val calendars = ours(Calendars.CONTENT_URI)
    private val events = ours(Events.CONTENT_URI)

    fun ownCalendars(): List<Long> = rows(calendars, arrayOf(Calendars._ID), IS_OURS) { it.getLong(0) }

    fun makeCalendar(): Long {
        val values = ContentValues().apply {
            put(Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
            put(Calendars.ACCOUNT_NAME, NAME)
            put(MARK_COLUMN, MARK)
            put(Calendars.NAME, NAME)
            put(Calendars.CALENDAR_DISPLAY_NAME, NAME)
            put(Calendars.OWNER_ACCOUNT, NAME)
            put(Calendars.CALENDAR_ACCESS_LEVEL, Calendars.CAL_ACCESS_OWNER)
            put(Calendars.CALENDAR_COLOR, COLOUR)
            put(Calendars.CALENDAR_TIME_ZONE, ZoneId.systemDefault().id)
            put(Calendars.VISIBLE, 1)
            put(Calendars.SYNC_EVENTS, 1)
        }
        return ContentUris.parseId(checkNotNull(resolver.insert(calendars, values)))
    }

    fun events(calendar: Long): List<StoredEvent> =
        rows(events, EVENT_COLUMNS, "${Events.CALENDAR_ID} = $calendar AND ${Events.DELETED} = 0", ::storedEvent)

    fun apply(calendar: Long, changes: CalendarChanges) {
        fun event(id: Long) = "${Events._ID} = $id AND ${Events.CALENDAR_ID} = $calendar"
        // The newest first: a changed occurrence is newer than its event, and left without it, it would count
        // as the runner's
        val remove = changes.remove.sortedDescending().map {
            ContentProviderOperation.newDelete(events)
                .withSelection("${event(it)} AND ($ENTRY IS NOT NULL OR ${Events.ORIGINAL_ID} IS NOT NULL)", null)
        }
        // Android 9 logs an operation with its values when its expected count is wrong, so a query before the
        // update has the count
        val update = changes.update.map { (id, row) ->
            val selection = "${event(id)} AND $ENTRY IS NOT NULL AND $IS_PLAIN"
            listOf(
                ContentProviderOperation.newAssertQuery(events).withSelection(selection, null).withExpectedCount(1),
                ContentProviderOperation.newUpdate(events).withSelection(selection, null).withValues(valuesOf(row)),
            )
        }
        val add = changes.add.map { (entry, row) ->
            ContentProviderOperation.newInsert(events)
                .withValues(valuesOf(row))
                .withValue(Events.CALENDAR_ID, calendar)
                .withValue(ENTRY, entry)
        }
        (remove.map(::listOf) + update + add.map(::listOf)).chunked(BATCH).forEach { write(calendar, it.flatten()) }
    }

    // With our events. In one transaction that fails when another event is in it by then
    fun removeCalendar(calendar: Long, own: Set<Long>) = write(
        calendar,
        listOf(
            ContentProviderOperation.newAssertQuery(events)
                .withSelection(
                    "${Events.CALENDAR_ID} = $calendar AND ${Events.DELETED} = 0 AND " +
                        "${Events._ID} NOT IN (${own.joinToString()})",
                    null,
                )
                .withExpectedCount(0),
            ContentProviderOperation.newDelete(calendars)
                .withSelection("${Calendars._ID} = $calendar AND $IS_OURS", null)
                .withExpectedCount(1),
        ),
    )

    // All of them or none, and none when the calendar is no longer ours
    private fun write(calendar: Long, operations: List<ContentProviderOperation.Builder>) {
        val isOurs = ContentProviderOperation.newAssertQuery(calendars)
            .withSelection("${Calendars._ID} = $calendar AND $IS_OURS", null)
            .withExpectedCount(1)
        val batch = (listOf(isOurs) + operations).mapTo(ArrayList()) { it.build() }
        resolver.applyBatch(CalendarContract.AUTHORITY, batch)
    }

    private fun <T> rows(uri: Uri, columns: Array<String>, selection: String, read: (Cursor) -> T): List<T> {
        val cursor = checkNotNull(resolver.query(uri, columns, selection, null, "_id"))
        return cursor.use { buildList { while (it.moveToNext()) add(read(it)) } }
    }
}

private fun ours(uri: Uri): Uri = uri.buildUpon()
    .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
    .appendQueryParameter(Calendars.ACCOUNT_NAME, NAME)
    .appendQueryParameter(Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
    .build()

private fun valuesOf(row: EventRow) = ContentValues().apply {
    put(Events.TITLE, row.title)
    put(Events.DESCRIPTION, row.notes)
    put(Events.DTSTART, row.startMs)
    put(Events.DTEND, row.endMs)
    put(Events.ALL_DAY, if (row.isAllDay) 1 else 0)
    put(Events.EVENT_TIMEZONE, row.timeZone)
    put(Events.AVAILABILITY, if (row.isFree) Events.AVAILABILITY_FREE else Events.AVAILABILITY_BUSY)
    put(Events.STATUS, if (row.isConfirmed) Events.STATUS_CONFIRMED else Events.STATUS_TENTATIVE)
}

private fun storedEvent(cursor: Cursor): StoredEvent {
    fun text(name: String): String? = cursor.getString(cursor.getColumnIndexOrThrow(name))
    fun number(name: String): Long? = text(name)?.toLong()
    return StoredEvent(
        id = cursor.getLong(0),
        entry = text(ENTRY),
        original = number(Events.ORIGINAL_ID),
        row = EventRow(
            title = text(Events.TITLE).orEmpty(),
            notes = text(Events.DESCRIPTION).orEmpty(),
            startMs = number(Events.DTSTART) ?: 0,
            endMs = number(Events.DTEND),
            isAllDay = number(Events.ALL_DAY) == 1L,
            timeZone = text(Events.EVENT_TIMEZONE),
            isFree = number(Events.AVAILABILITY) == Events.AVAILABILITY_FREE.toLong(),
            isConfirmed = number(Events.STATUS) == Events.STATUS_CONFIRMED.toLong(),
            isPlain = REPEATING.all { text(it).isNullOrEmpty() },
        ),
    )
}
