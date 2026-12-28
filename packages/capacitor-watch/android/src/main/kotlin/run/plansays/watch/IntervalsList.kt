package run.plansays.watch

import android.content.Context
import android.util.Log
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Base64
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

private const val ACTIVITIES = "https://intervals.icu/api/v1/athlete/0/activities"
private const val FIELDS =
    "id,start_date_local,start_date,type,source,elapsed_time,moving_time,distance,analyzed"
private const val TIMEOUT_MS = 20_000
private const val MOST_BYTES = 1024 * 1024

// kind: token, or key for the runner's own API key, only in a developer's build. No data class, whose
// text would show the value
internal class Access(kind: String, value: String) {
    val authorization =
        if (kind == "token") "Bearer $value"
        else "Basic ${Base64.getEncoder().encodeToString("API_KEY:$value".toByteArray())}"
}

internal fun accessOf(kind: String?, value: String?): Access? =
    if (kind in listOf("token", "key") && !value.isNullOrEmpty()) Access(kind!!, value) else null

// The runner's activities at intervals.icu, for one request
internal class IntervalsList(
    private val access: Access,
    override val since: LocalDate,
    private val zone: ZoneId,
    private val open: (URL) -> HttpURLConnection = { it.openConnection() as HttpURLConnection },
    private val read: (String) -> List<ListedActivity> = ::readActivities,
    private val now: () -> Instant = Instant::now,
) : RunList {
    private var isStopped = false
    private var connection: HttpURLConnection? = null

    override fun ask(oldest: LocalDate, newest: LocalDate, newOnes: (List<TimedRun>) -> Set<String>): Answer {
        val request = synchronized(this) {
            if (isStopped) return Answer.Failed
            open(URL("$ACTIVITIES?oldest=$oldest&newest=$newest&fields=$FIELDS")).also { connection = it }
        }
        return try {
            request.connectTimeout = TIMEOUT_MS
            request.readTimeout = TIMEOUT_MS
            // Another address must not get the access
            request.instanceFollowRedirects = false
            request.useCaches = false
            request.setRequestProperty("Authorization", access.authorization)
            // Closing a connection that isn't open yet does nothing
            if (synchronized(this) { isStopped }) Answer.Failed else answerOf(request)
        } catch (e: Exception) {
            failed(e)
        } catch (e: StackOverflowError) {
            // JSONArray follows lists in lists however deep they go
            failed(e)
        } finally {
            request.disconnect()
        }
    }

    // The text of the error could hold the access or something of a run
    private fun failed(e: Throwable): Answer {
        Log.w("IntervalsList", "The list was not read (${e.javaClass.simpleName})")
        return Answer.Failed
    }

    private fun answerOf(request: HttpURLConnection): Answer = when (request.responseCode) {
        200 -> Answer.Runs(read(request.inputStream.use(::textOf)).mapNotNull { finishedRun(it, zone) })
        401, 403 -> Answer.Refused
        429 -> Answer.Busy(retryAt(request.getHeaderField("Retry-After"), now()))
        else -> Answer.Failed
    }

    private fun textOf(body: InputStream): String {
        val bytes = body.readAtMost(MOST_BYTES + 1)
        if (bytes.size > MOST_BYTES) throw IOException("The answer is too long")
        return bytes.decodeToString()
    }

    // On a thread of its own, as Android allows no closing of a connection on the main one
    override fun stop() {
        val request = synchronized(this) {
            isStopped = true
            connection
        }
        if (request != null) thread(name = "IntervalsListStop") { request.disconnect() }
    }
}

// Android has readNBytes only from version 13 on
private fun InputStream.readAtMost(most: Int): ByteArray {
    val bytes = ByteArrayOutputStream()
    val part = ByteArray(8192)
    while (bytes.size() < most) {
        val count = read(part, 0, minOf(part.size, most - bytes.size()))
        if (count < 0) break
        bytes.write(part, 0, count)
    }
    return bytes.toByteArray()
}

// Throws JSONException when it is no list. An entry that is none stays as one that says nothing
internal fun readActivities(text: String): List<ListedActivity> {
    val list = JSONArray(text)
    return List(list.length()) { i ->
        val entry = list.optJSONObject(i) ?: JSONObject()
        fun word(name: String) = entry.opt(name) as? String
        fun number(name: String) = (entry.opt(name) as? Number)?.toDouble()
        ListedActivity(
            id = word("id"),
            source = word("source"),
            type = word("type"),
            start = word("start_date"),
            startLocal = word("start_date_local"),
            elapsedS = number("elapsed_time"),
            movingS = number("moving_time"),
            distanceM = number("distance"),
            analyzed = word("analyzed"),
        )
    }
}

// The access the app saved with ServerConnect; null when there is none
internal fun readIntervalsAccess(context: Context): Access? {
    val stored = KeyStore(context, "intervals").get() ?: return null
    return try {
        val json = JSONObject(stored)
        accessOf(json.opt("kind") as? String, json.opt("value") as? String)
    } catch (_: JSONException) {
        // Its message would hold the access
        null
    }
}
