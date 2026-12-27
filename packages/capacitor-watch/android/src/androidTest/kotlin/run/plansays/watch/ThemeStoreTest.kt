package run.plansays.watch

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ThemeStoreTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext

    @After
    fun empty() {
        app.getSharedPreferences(SETTINGS, Context.MODE_PRIVATE).edit().clear().commit()
    }

    @Test
    fun followsThePhoneUntilTheRunnerChooses() {
        assertEquals(AppTheme.SYSTEM, ThemeStore(app).theme)
    }

    @Test
    fun keepsTheThemeAcrossLaunches() {
        for (theme in AppTheme.entries) {
            ThemeStore(app).theme = theme
            assertEquals(theme, ThemeStore(app).theme)
        }
    }

    @Test
    fun followsThePhoneWhenItDoesNotKnowTheStoredTheme() {
        app.getSharedPreferences(SETTINGS, Context.MODE_PRIVATE).edit().putString("theme", "pink").commit()
        assertEquals(AppTheme.SYSTEM, ThemeStore(app).theme)
    }
}
