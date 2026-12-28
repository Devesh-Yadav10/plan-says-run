package run.plansays.watch

import android.content.Context
import android.util.Log
import java.io.File
import java.io.IOException
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

private const val STATE = "state"

// One for all, as the plugin, the job and its thread each have a store of their own
private val lock = Any()

internal class RunCheckStore(context: Context) : CheckStates {
    private val preferences = context.getSharedPreferences("plansays.runChecks", Context.MODE_PRIVATE)

    override fun <T> locked(use: () -> T): T = synchronized(lock) { use() }

    override fun read(): CheckState = locked {
        val stored = preferences.getString(STATE, null) ?: return@locked CheckState()
        try {
            stateOf(JSONObject(stored))
        } catch (e: JSONException) {
            Log.w("RunCheckStore", "The saved state was not read (${e.javaClass.simpleName})")
            CheckState()
        }
    }

    override fun change(edit: (CheckState) -> CheckState) = locked {
        val json = edit(read()).toJson().toString()
        if (!preferences.edit().putString(STATE, json).commit()) throw IOException("Could not save")
    }
}

private fun CheckState.toJson() = JSONObject()
    .put("plan", plan?.toJson())
    .put("used", used[CheckSource.INTERVALS]?.toJson())
    .put("usedHealth", used[CheckSource.HEALTH]?.toJson())
    .put("notified", notified?.toJson())
    .put("pausedUntil", pausedUntil)
    .put("ended", hasEnded)
    .put("offered", isOffered)
    .put("asked", wasAsked)
    .put("untapped", untapped?.toString())

private fun Slot.toJson() = JSONObject().put("date", date.toString()).put("index", index)

private fun Notified.toJson() = JSONObject()
    .put("date", date.toString())
    .put("runs", JSONArray(runs.map { it.span.toJson().put("id", it.id).put("source", it.source.job) }))

private fun Span.toJson() = JSONObject().put("start", start.toString()).put("end", end.toString())

private fun stateOf(json: JSONObject) = CheckState(
    plan = json.optJSONObject("plan")?.let(::checkPlanOf),
    used = buildMap {
        json.optJSONObject("used")?.let { put(CheckSource.INTERVALS, slotOf(it)) }
        json.optJSONObject("usedHealth")?.let { put(CheckSource.HEALTH, slotOf(it)) }
    },
    notified = json.optJSONObject("notified")?.let(::notifiedOf),
    pausedUntil = json.getLong("pausedUntil"),
    hasEnded = json.getBoolean("ended"),
    isOffered = json.getBoolean("offered"),
    wasAsked = json.getBoolean("asked"),
    untapped = if (json.has("untapped")) json.day("untapped") else null,
)

private fun slotOf(json: JSONObject) = Slot(json.day("date"), json.getInt("index"))

private fun notifiedOf(json: JSONObject): Notified {
    // Saved when there was only intervals.icu, without the times: no run is a copy of these
    val ids = json.optJSONArray("ids")?.let(::textsOf)
    val day = json.day("date")
    val noTime = day.atStartOfDay(ZoneOffset.UTC).toInstant()
    val runs = ids?.map { Told(it, CheckSource.INTERVALS, Span(noTime, noTime)) }
        ?: json.getJSONArray("runs").objects().map { Told(it.text("id"), it.source(), it.span()) }
    return Notified(day, runs)
}

private fun JSONObject.source(): CheckSource = getInt("source").let { job ->
    CheckSource.entries.find { it.job == job } ?: throw JSONException("source is none")
}

private fun CheckPlan.toJson() = JSONObject()
    .put("since", since?.toString())
    .put(
        "days",
        JSONArray(
            days.map {
                JSONObject().put("date", it.date.toString()).put("distanceM", it.distanceM).put("movingS", it.movingS)
            },
        ),
    )
    .put("words", JSONObject().put("channel", words.channel).put("title", words.title).put("body", words.body))
    .put("held", JSONArray(held.map { it.toJson() }))

// Also of what the app sends. Throws JSONException when something is missing or makes no sense
internal fun checkPlanOf(json: JSONObject): CheckPlan {
    val words = json.getJSONObject("words")
    return CheckPlan(
        since = if (json.has("since")) json.day("since") else null,
        days = json.getJSONArray("days").objects().map {
            CheckDay(it.day("date"), it.least("distanceM"), it.least("movingS"))
        },
        words = Words(words.text("channel"), words.text("title"), words.text("body")),
        // Missing in a state saved before it was there
        held = if (json.has("held")) json.getJSONArray("held").objects().map { it.span() } else emptyList(),
    )
}

private fun JSONArray.objects(): List<JSONObject> = List(length(), ::getJSONObject)

private fun JSONObject.span() = Span(instant("start"), instant("end"))

private fun JSONObject.instant(name: String): Instant = try {
    Instant.parse(text(name))
} catch (_: DateTimeException) {
    null
}?.takeIf { it.atOffset(ZoneOffset.UTC).year in USABLE_YEARS } ?: throw JSONException("$name is no usable time")

// getString would take a number for a text
private fun JSONObject.text(name: String) = get(name) as? String ?: throw JSONException("$name is no text")

private fun JSONObject.day(name: String): LocalDate =
    readDay(text(name)) ?: throw JSONException("$name is no usable date")

// NaN would let every run count or none
private fun JSONObject.least(name: String): Double? {
    if (isNull(name)) return null
    val value = (get(name) as? Number)?.toDouble()
    if (value == null || !value.isFinite() || value < 0) throw JSONException("$name is no amount")
    return value
}

private fun textsOf(list: JSONArray): Set<String> =
    List(list.length()) { list.opt(it) as? String }.filterNotNull().toSet()

// The app's note of the runs from intervals.icu it needs nothing more from; it is never changed here.
// DATA_FOLDER and RUNS_KEY of the app
private const val RUNS_FILE = "plansays/plansays.intervals.runs.json"

// null when it can't be read, such as while the app writes it
internal fun readHandledRuns(filesDir: File): Set<String>? {
    val file = File(filesDir, RUNS_FILE)
    if (!file.exists()) return emptySet()
    return try {
        val note = JSONObject(file.readText())
        // Older notes have the day of each run
        note.optJSONObject("handled")?.keys()?.asSequence()?.toSet()
            ?: note.optJSONArray("handled")?.let(::textsOf).orEmpty()
    } catch (e: IOException) {
        unreadable(e)
    } catch (e: JSONException) {
        unreadable(e)
    }
}

private fun unreadable(e: Exception): Set<String>? {
    Log.w("RunCheckStore", "The note of the handled runs was not read (${e.javaClass.simpleName})")
    return null
}
