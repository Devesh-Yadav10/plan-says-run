package run.plansays.watch

import android.app.UiModeManager
import android.content.Context
import android.os.Build
import androidx.appcompat.app.AppCompatDelegate

internal const val SETTINGS = "plansays.settings"
private const val THEME = "theme"

internal enum class AppTheme(val word: String) {
    SYSTEM("system"),
    LIGHT("light"),
    DARK("dark");

    companion object {
        fun of(word: String?) = entries.find { it.word == word }
    }
}

class ThemeStore(private val context: Context) {
    private val preferences = context.getSharedPreferences(SETTINGS, Context.MODE_PRIVATE)

    internal var theme: AppTheme
        get() = AppTheme.of(preferences.getString(THEME, null)) ?: AppTheme.SYSTEM
        set(theme) {
            preferences.edit().putString(THEME, theme.word).commit()
        }

    // Before the activity is created, so that its first drawing has the theme, and after a change
    fun apply() {
        val theme = theme
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android keeps this one, so the launch screen has the theme too. Auto follows the phone
            context.getSystemService(UiModeManager::class.java).setApplicationNightMode(
                when (theme) {
                    AppTheme.SYSTEM -> UiModeManager.MODE_NIGHT_AUTO
                    AppTheme.LIGHT -> UiModeManager.MODE_NIGHT_NO
                    AppTheme.DARK -> UiModeManager.MODE_NIGHT_YES
                },
            )
        } else {
            AppCompatDelegate.setDefaultNightMode(
                when (theme) {
                    AppTheme.SYSTEM -> AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
                    AppTheme.LIGHT -> AppCompatDelegate.MODE_NIGHT_NO
                    AppTheme.DARK -> AppCompatDelegate.MODE_NIGHT_YES
                },
            )
        }
    }
}
