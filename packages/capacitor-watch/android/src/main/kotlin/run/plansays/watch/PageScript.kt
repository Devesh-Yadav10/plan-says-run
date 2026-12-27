package run.plansays.watch

import org.json.JSONArray
import org.json.JSONObject

// Runs before the page's own scripts on every load: the page reads the chosen language from a file,
// too late for its loading screen, and the web view knows neither the text size nor, before version
// 140, what the bars cover
internal fun startScript(languages: List<String>, chosen: String?, fontScale: Float, area: SafeArea): String {
    val phone = JSONObject()
        .put("languages", JSONArray(languages))
        .put("chosen", chosen)
        .put("fontScale", number(fontScale))
    return "window.plansaysPhone = ${escaped(phone)};\n${safeAreaScript(area)}"
}

// For the page that is open. Its languages stay those of its launch, as on iOS. A page that has only
// just been opened may have no elements yet
internal fun changeScript(fontScale: Float, area: SafeArea) = """
    (() => {
      if (window.plansaysPhone) {
        window.plansaysPhone.fontScale = ${number(fontScale)};
        window.dispatchEvent(new Event('plansaysfontscale'));
      }
      const set = () => {
        ${safeAreaScript(area)}
      };
      if (document.documentElement) set();
      else new MutationObserver((_, o) => { o.disconnect(); set(); }).observe(document, { childList: true });
    })()
""".trimIndent()

// tokens.css has the values for everywhere else
private fun safeAreaScript(area: SafeArea) =
    "document.documentElement.style.setProperty('--safe-top', '${area.top}px');" +
        "document.documentElement.style.setProperty('--safe-bottom', '${area.bottom}px');"

// As Android shows it: 1.3, not 1.2999999523162842
private fun number(value: Float): Double = value.toString().toDouble()

// JSON is JavaScript but for these, which end a script or a line
private fun escaped(json: JSONObject) = json.toString()
    .replace("<", "\\u003c")
    .replace("\u2028", "\\u2028")
    .replace("\u2029", "\\u2029")
