package run.plansays.watch

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.PackageManager
import android.database.DatabaseUtils
import android.net.Uri
import android.os.ParcelFileDescriptor.AutoCloseInputStream
import android.provider.CalendarContract
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Events
import androidx.test.platform.app.InstrumentationRegistry

private const val RUNNER = "Test runner"
private const val OURS = "Plan Says Run"

// The calendars of the phone, seen and changed as a calendar app does it
internal class CalendarTestPhone {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    val app: Context = instrumentation.targetContext
    val resolver = app.contentResolver
    val preferences = app.getSharedPreferences("plansays.calendar", Context.MODE_PRIVATE)

    // Taking the real access away ends the process of the test
    val withoutAccess = object : ContextWrapper(app) {
        override fun checkPermission(permission: String, pid: Int, uid: Int) = PackageManager.PERMISSION_DENIED
    }

    // As the privacy settings of some phones do it: the permission stays, but Android shows no calendar
    fun whileHidden(test: () -> Unit) {
        // Android 9 knows only the first, newer ones follow the second
        fun set(mode: String) = listOf("", "--uid ").forEach {
            shell("cmd appops set $it${app.packageName} READ_CALENDAR $mode")
        }
        set("ignore")
        try {
            test()
        } finally {
            set("allow")
        }
    }

    // Of every process: the calendar provider has its own
    fun log() = shell("logcat -d")

    private fun shell(command: String): String =
        AutoCloseInputStream(instrumentation.uiAutomation.executeShellCommand(command)).use { it.readBytes().decodeToString() }

    fun prepare() {
        for (permission in listOf(Manifest.permission.READ_CALENDAR, Manifest.permission.WRITE_CALENDAR)) {
            instrumentation.uiAutomation.grantRuntimePermission(app.packageName, permission)
        }
        check(calendars().isEmpty()) { "There are calendars that this test did not make" }
        preferences.edit().clear().commit()
    }

    fun empty() {
        calendars().forEach { delete(Calendars.CONTENT_URI, it.id) }
        preferences.edit().clear().commit()
    }

    // Those with the app's account name and those of the runner of the test
    fun calendars(account: String? = null): List<ContentValues> {
        val names = listOfNotNull(account).ifEmpty { listOf(OURS, RUNNER) }.joinToString { "'$it'" }
        return rows(Calendars.CONTENT_URI, "${Calendars.ACCOUNT_NAME} IN ($names)")
    }

    val own get() = calendars(OURS)

    fun events(calendar: Long) = rows(Events.CONTENT_URI, "${Events.CALENDAR_ID} = $calendar")

    fun rows(uri: Uri, selection: String): List<ContentValues> =
        resolver.query(uri, null, selection, null, "_id")!!.use { cursor ->
            buildList {
                while (cursor.moveToNext()) add(ContentValues().also { DatabaseUtils.cursorRowToContentValues(cursor, it) })
            }
        }

    fun makeCalendar(account: String = RUNNER, mark: String? = null): Long {
        val values = valuesOf(
            Calendars.ACCOUNT_NAME to account,
            Calendars.ACCOUNT_TYPE to CalendarContract.ACCOUNT_TYPE_LOCAL,
            Calendars.CALENDAR_DISPLAY_NAME to account,
            Calendars.CALENDAR_ACCESS_LEVEL to Calendars.CAL_ACCESS_OWNER,
            Calendars.OWNER_ACCOUNT to account,
            Calendars.CAL_SYNC1 to mark,
        )
        return ContentUris.parseId(resolver.insert(asSyncAdapter(Calendars.CONTENT_URI, account), values)!!)
    }

    // An event of the runner
    fun makeEvent(calendar: Long, title: String = "Dentist"): Long = insert(
        Events.CONTENT_URI,
        Events.CALENDAR_ID to calendar,
        Events.TITLE to title,
        Events.DTSTART to 1_800_000_000_000,
        Events.DTEND to 1_800_003_600_000,
        Events.EVENT_TIMEZONE to "UTC",
    )

    // As the app marks its own, which a calendar app can't do
    fun mark(event: Long, entry: String) {
        val uri = asSyncAdapter(Events.CONTENT_URI, OURS)
        resolver.update(uri, valuesOf(Events.SYNC_DATA1 to entry), "${Events._ID} = $event", null)
    }

    fun insert(uri: Uri, vararg values: Pair<String, Any?>) = ContentUris.parseId(resolver.insert(uri, valuesOf(*values))!!)

    fun change(event: Long, vararg values: Pair<String, Any?>) {
        val uri = ContentUris.withAppendedId(Events.CONTENT_URI, event)
        check(resolver.update(uri, valuesOf(*values), null, null) == 1)
    }

    fun delete(uri: Uri, id: Long) = check(resolver.delete(ContentUris.withAppendedId(uri, id), null, null) == 1)

    private fun asSyncAdapter(uri: Uri, account: String) = uri.buildUpon()
        .appendQueryParameter(CalendarContract.CALLER_IS_SYNCADAPTER, "true")
        .appendQueryParameter(Calendars.ACCOUNT_NAME, account)
        .appendQueryParameter(Calendars.ACCOUNT_TYPE, CalendarContract.ACCOUNT_TYPE_LOCAL)
        .build()
}

internal val ContentValues.id: Long get() = getAsLong("_id")
internal val ContentValues.title: String? get() = getAsString(Events.TITLE)

private fun valuesOf(vararg values: Pair<String, Any?>) = ContentValues().apply {
    for ((name, value) in values) if (value == null) putNull(name) else put(name, value.toString())
}
