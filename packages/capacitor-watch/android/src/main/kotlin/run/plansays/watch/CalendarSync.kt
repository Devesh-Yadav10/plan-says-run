package run.plansays.watch

import android.Manifest
import android.content.Context
import android.util.Log
import androidx.core.content.PermissionChecker
import com.getcapacitor.PluginCall
import java.io.IOException
import java.time.ZoneId
import java.util.concurrent.Executors

private const val ID = "id"

// Messages go to the log, so they hold no words or times of an event
internal sealed class CalendarFailure(val code: String, message: String) : Exception(message) {
    class NotAuthorized : CalendarFailure("notAuthorized", "Plan Says Run has no access to the calendars")
    class Gone : CalendarFailure("calendarGone", "The calendar of Plan Says Run can't be found")
    class Invalid(rule: String, index: Int? = null) :
        CalendarFailure("invalidEvent", if (index == null) rule else "Event $index: $rule")
    class Failed(cause: Throwable) :
        CalendarFailure("failed", "The calendar did not work (${cause.javaClass.simpleName})")
}

// Keeps the app's calendar in step with the wanted events. Throws only CalendarFailure
internal class CalendarSync(private val context: Context) {
    private val store = CalendarStore(context.contentResolver)
    private val preferences = context.getSharedPreferences("plansays.calendar", Context.MODE_PRIVATE)

    private var storedId: Long?
        get() = if (preferences.contains(ID)) preferences.getLong(ID, 0) else null
        set(id) {
            val edit = preferences.edit()
            if (id == null) edit.remove(ID) else edit.putLong(ID, id)
            if (!edit.commit()) throw IOException("Could not save")
        }

    // Also false when a privacy setting of the phone hides the calendars although the permission is given
    val isAllowed: Boolean
        get() = listOf(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)
            .all { PermissionChecker.checkSelfPermission(context, it) == PermissionChecker.PERMISSION_GRANTED }

    fun replaceAll(events: List<WantedEvent>) = failing {
        if (!isAllowed) throw CalendarFailure.NotAuthorized()
        val wanted = rowsOf(events)
        val own = store.ownCalendars()
        val calendar = storedId?.takeIf { it in own } ?: own.firstOrNull() ?: when {
            storedId != null -> throw CalendarFailure.Gone()
            wanted.isEmpty() -> return@failing
            else -> store.makeCalendar()
        }
        if (storedId != calendar) storedId = calendar
        store.apply(calendar, calendarChanges(wanted, store.events(calendar)))
        (own - calendar).forEach(::removeOurs)
    }

    fun remove() = failing {
        if (!isAllowed) {
            if (storedId == null) return@failing
            throw CalendarFailure.NotAuthorized()
        }
        store.ownCalendars().forEach(::removeOurs)
        storedId = null
    }

    // The calendar goes too when nothing else is in it
    private fun removeOurs(calendar: Long) {
        val changes = calendarChanges(emptyMap(), store.events(calendar))
        if (changes.holdsOthers) store.apply(calendar, changes) else store.removeCalendar(calendar, changes.remove)
    }

    private fun failing(work: () -> Unit) = try {
        work()
    } catch (e: CalendarFailure) {
        throw e
    } catch (_: SecurityException) {
        throw CalendarFailure.NotAuthorized()
    } catch (e: Exception) {
        throw CalendarFailure.Failed(e)
    }
}

private fun rowsOf(events: List<WantedEvent>): Map<String, EventRow> {
    val zone = ZoneId.systemDefault()
    val rows = mutableMapOf<String, EventRow>()
    events.forEachIndexed { index, event ->
        val row = try {
            rowOf(event, zone)
        } catch (e: InvalidEvent) {
            throw CalendarFailure.Invalid(e.rule, index)
        }
        if (rows.put(event.id, row) != null) throw CalendarFailure.Invalid("the id of another event", index)
    }
    return rows
}

// Does what the plugin asks, one after the other, also when Android makes the plugin again meanwhile
internal object CalendarWork {
    private val worker = Executors.newSingleThreadExecutor { Thread(it, "CalendarSync") }

    fun start(call: PluginCall, work: () -> Unit) = worker.execute {
        try {
            work()
            call.resolve()
        } catch (e: Throwable) {
            // Also an Error, or the call would get no answer
            val failure = e as? CalendarFailure ?: CalendarFailure.Failed(e)
            Log.w("CalendarSync", "${failure.code}: ${failure.message}")
            call.reject(failure.message, failure.code)
        }
    }
}
