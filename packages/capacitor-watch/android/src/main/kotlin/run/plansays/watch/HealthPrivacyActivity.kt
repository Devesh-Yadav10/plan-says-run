package run.plansays.watch

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.view.View
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsCompat.Type
import java.util.Locale

// What the app does with Health Connect's data, which Android's own permission screens link to. Any app
// can open it, so it reads nothing of the intent
class HealthPrivacyActivity : AppCompatActivity() {
    override fun attachBaseContext(base: Context) {
        ThemeStore(base).apply()
        val chosen = LanguageStore(base).words?.chosen ?: return super.attachBaseContext(base)
        val language = Configuration().apply { setLocale(Locale.forLanguageTag(chosen)) }
        super.attachBaseContext(base.createConfigurationContext(language))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        setContentView(R.layout.health_privacy)
        val texts = findViewById<View>(R.id.health_privacy_texts)
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.health_privacy)) { _, insets ->
            val bars = insets.getInsets(Type.systemBars() or Type.displayCutout())
            texts.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        findViewById<View>(R.id.health_privacy_link).setOnClickListener { openPolicy() }
    }

    private fun openPolicy() = try {
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(getString(R.string.health_privacy_address))))
    } catch (_: ActivityNotFoundException) {
        // A phone without a browser: the texts above say the same in short
    }
}
