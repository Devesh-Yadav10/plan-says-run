package run.plansays.watch

import android.content.Context
import android.util.Log
import org.json.JSONException
import org.json.JSONObject

private const val LANGUAGE = "language"

// What Android says without the app, as the app handed it over. chosen: null when the phone decides.
// missedRuns: for the notification of #249
internal data class NativeLanguage(val language: String, val chosen: String?, val missedRuns: MissedRuns) {
    data class MissedRuns(val title: String, val body: String, val dayFormat: String, val timeFormat: String)

    fun toJson(): JSONObject = JSONObject()
        .put("language", language)
        .put("chosen", chosen)
        .put(
            "missedRuns",
            JSONObject()
                .put("title", missedRuns.title)
                .put("body", missedRuns.body)
                .put("dayFormat", missedRuns.dayFormat)
                .put("timeFormat", missedRuns.timeFormat),
        )

    companion object {
        // Throws JSONException when a word is missing or no text
        fun of(json: JSONObject): NativeLanguage {
            val words = json.getJSONObject("missedRuns")
            return NativeLanguage(
                language = json.text("language"),
                chosen = if (json.isNull("chosen")) null else json.text("chosen"),
                missedRuns = MissedRuns(
                    title = words.text("title"),
                    body = words.text("body"),
                    dayFormat = words.text("dayFormat"),
                    timeFormat = words.text("timeFormat"),
                ),
            )
        }

        // getString would take a number for a text
        private fun JSONObject.text(name: String) =
            get(name) as? String ?: throw JSONException("$name is no text")
    }
}

internal class LanguageStore(context: Context) {
    private val preferences = context.getSharedPreferences(SETTINGS, Context.MODE_PRIVATE)

    // null until the app has handed them over
    var words: NativeLanguage?
        get() {
            val stored = preferences.getString(LANGUAGE, null) ?: return null
            return try {
                NativeLanguage.of(JSONObject(stored))
            } catch (e: JSONException) {
                Log.w("LanguageStore", "The stored words were not read", e)
                null
            }
        }
        set(words) {
            preferences.edit().putString(LANGUAGE, words?.toJson()?.toString()).commit()
        }
}
