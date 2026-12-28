package run.plansays.watch

import android.content.Context
import android.util.Log
import java.io.IOException
import java.time.DateTimeException
import java.time.Instant
import java.time.LocalDate
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

private const val STATE = "state"

private val lock = Any()

// What a run can come without at first
internal enum class RunPart(val word: String) {
    DISTANCE("distance"),
    HEART_RATE("heartRate"),
    CLIMB("climb"),
    LAPS("laps"),
}

// at: when the app was first given it. parts: what it had the last time
internal data class GivenRun(val at: Instant, val parts: Set<RunPart>)

// A run or activity that was seen but not handled. passes: how often the app was given it in vain
internal data class OpenSession(val end: Instant, val passes: Int)

// since: the day it was connected, null when it isn't. token: for the sessions deleted since. lastPass:
// when the runs of the last pass that worked were read. held: the runs without distance, and when each
// was first seen. failed: the sessions that can't be read, and when that was first so. recent: the handled
// runs that can still be filled in. handled: every run and activity the app is done with, kept for good.
// open: what the last pass that worked left, which is looked for however old it is. mustRevoke: the
// permissions are to be given back when the runner leaves the app. past: the runner asked for the runs
// from before that day
internal data class HealthState(
    val since: LocalDate? = null,
    val token: String? = null,
    val lastPass: Instant? = null,
    val held: Map<String, Instant> = emptyMap(),
    val failed: Map<String, Instant> = emptyMap(),
    val recent: Map<String, GivenRun> = emptyMap(),
    val handled: Set<String> = emptySet(),
    val open: Map<String, OpenSession> = emptyMap(),
    val mustRevoke: Boolean = false,
    val past: Boolean = false,
) {
    fun connected(today: LocalDate, token: String?) =
        disconnected().copy(since = today, token = token, mustRevoke = false)

    fun disconnected() = copy(
        since = null,
        token = null,
        lastPass = null,
        held = emptyMap(),
        failed = emptyMap(),
        open = emptyMap(),
        past = false,
    )
}

internal interface HealthStates {
    fun read(): HealthState

    // Throws when it could not be saved
    fun change(edit: (HealthState) -> HealthState)
}

internal class HealthStore(context: Context) : HealthStates {
    private val preferences = context.getSharedPreferences("plansays.health", Context.MODE_PRIVATE)

    override fun read(): HealthState = synchronized(lock) {
        val stored = preferences.getString(STATE, null) ?: return HealthState()
        try {
            stateOf(JSONObject(stored))
        } catch (e: JSONException) {
            unreadable(e)
        } catch (e: DateTimeException) {
            unreadable(e)
        }
    }

    // Not connected then, so the runner connects again
    private fun unreadable(e: Exception): HealthState {
        Log.w("HealthStore", "The saved state was not read (${e.javaClass.simpleName})")
        return HealthState()
    }

    override fun change(edit: (HealthState) -> HealthState) = synchronized(lock) {
        val json = edit(read()).toJson().toString()
        if (!preferences.edit().putString(STATE, json).commit()) throw IOException("Could not save")
    }
}

private fun HealthState.toJson() = JSONObject()
    .put("since", since?.toString())
    .put("token", token)
    .put("lastPass", lastPass?.toEpochMilli())
    .put("held", held.toJson())
    .put("failed", failed.toJson())
    .put("recent", JSONObject(recent.mapValues { it.value.toJson() }))
    .put("handled", JSONArray(handled))
    .put("open", JSONObject(open.mapValues { it.value.toJson() }))
    .put("mustRevoke", mustRevoke)
    .put("past", past)

private fun Map<String, Instant>.toJson() = JSONObject(mapValues { it.value.toEpochMilli() })

private fun GivenRun.toJson() =
    JSONObject().put("at", at.toEpochMilli()).put("parts", JSONArray(parts.map { it.word }))

private fun OpenSession.toJson() = JSONObject().put("end", end.toEpochMilli()).put("passes", passes)

private fun stateOf(json: JSONObject) = HealthState(
    since = if (json.has("since")) LocalDate.parse(json.getString("since")) else null,
    token = if (json.has("token")) json.getString("token") else null,
    lastPass = if (json.has("lastPass")) json.instant("lastPass") else null,
    held = json.getJSONObject("held").instants(),
    // Missing in a state saved before it was there
    failed = if (json.has("failed")) json.getJSONObject("failed").instants() else emptyMap(),
    recent = json.getJSONObject("recent").let { recent ->
        recent.keys().asSequence().associateWith { givenRunOf(recent.getJSONObject(it)) }
    },
    handled = json.getJSONArray("handled").let { ids -> List(ids.length(), ids::getString).toSet() },
    open = json.getJSONObject("open").let { open ->
        open.keys().asSequence().associateWith { id ->
            open.getJSONObject(id).let { OpenSession(it.instant("end"), it.getInt("passes")) }
        }
    },
    mustRevoke = json.getBoolean("mustRevoke"),
    // Missing in a state saved before it was there
    past = json.optBoolean("past"),
)

private fun givenRunOf(json: JSONObject): GivenRun {
    val words = json.getJSONArray("parts").let { List(it.length(), it::getString) }
    return GivenRun(json.instant("at"), RunPart.entries.filter { it.word in words }.toSet())
}

private fun JSONObject.instants() = keys().asSequence().associateWith(::instant)

private fun JSONObject.instant(name: String): Instant = Instant.ofEpochMilli(getLong(name))
