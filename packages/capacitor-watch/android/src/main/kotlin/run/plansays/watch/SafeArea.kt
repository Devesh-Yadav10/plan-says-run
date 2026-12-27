package run.plansays.watch

// What the bars of the phone cover of the page, in its own pixels
internal data class SafeArea(val top: Float, val bottom: Float)

// From pixels of the screen. The page ends above the keyboard, which covers the bar at the bottom
internal fun safeArea(top: Int, bottom: Int, keyboard: Int, density: Float) =
    SafeArea(top / density, maxOf(0, bottom - keyboard) / density)
