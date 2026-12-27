package run.plansays.watch

import org.junit.Assert.assertEquals
import org.junit.Test

class SafeAreaTest {
    @Test
    fun `is in pixels of the page, not of the screen`() {
        assertEquals(SafeArea(top = 24f, bottom = 48f), safeArea(top = 63, bottom = 126, keyboard = 0, density = 2.625f))
    }

    @Test
    fun `the keyboard covers the bar at the bottom`() {
        assertEquals(SafeArea(top = 24f, bottom = 0f), safeArea(top = 48, bottom = 96, keyboard = 600, density = 2f))
    }

    @Test
    fun `a row of keys that is lower than the bar leaves the rest of it`() {
        assertEquals(SafeArea(top = 24f, bottom = 8f), safeArea(top = 48, bottom = 96, keyboard = 80, density = 2f))
    }
}
