package run.plansays.watch

import android.content.Context
import android.util.Log
import java.io.File
import java.io.IOException
import java.time.LocalDate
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
    .put("used", used?.let { JSONObject().put("date", it.date.toString()).put("index", it.index) })
    .put("notified", notified?.let { JSONObject().put("date", it.date.toString()).put("ids", JSONArray(it.ids)) })
    .put("pausedUntil", pausedUntil)
    .put("ended", hasEnded)
    .put("offered", isOffered)
    .put("asked", wasAsked)
    .put("untapped", untapped?.toString())

private fun stateOf(json: JSONObject) = CheckState(
    plan = json.optJSONObject("plan")?.let(::checkPlanOf),
    used = json.optJSONObject("used")?.let { Slot(it.day("date"), it.getInt("index")) },
    notified = json.optJSONObject("notified")?.let { Notified(it.day("date"), textsOf(it.getJSONArray("ids"))) },
    pausedUntil = json.getLong("pausedUntil"),
    hasEnded = json.getBoolean("ended"),
    isOffered = json.getBoolean("offered"),
    wasAsked = json.getBoolean("asked"),
    untapped = if (json.has("untapped")) json.day("untapped") else null,
)

private fun CheckPlan.toJson() = JSONObject()
    .put("since", since.toString())
    .put(
        "days",
        JSONArray(
            days.map {
                JSONObject().put("date", it.date.toString()).put("distanceM", it.distanceM).put("movingS", it.movingS)
            },
        ),
    )
    .put("words", JSONObject().put("channel", words.channel).put("title", words.title).put("body", words.body))

// Also of what the app sends. Throws JSONException when something is missing or makes no sense
internal fun checkPlanOf(json: JSONObject): CheckPlan {
    val days = json.getJSONArray("days")
    val words = json.getJSONObject("words")
    return CheckPlan(
        since = json.day("since"),
        days = List(days.length()) { i ->
            val day = days.getJSONObject(i)
            CheckDay(day.day("date"), day.least("distanceM"), day.least("movingS"))
        },
        words = Words(words.text("channel"), words.text("title"), words.text("body")),
    )
}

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
