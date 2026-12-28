package run.plansays.watch

import androidx.health.connect.client.records.ExerciseSessionRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HealthActivityTypeTest {
    @Test
    fun `the two running types are no activity`() {
        assertNull(healthActivityType(ExerciseSessionRecord.EXERCISE_TYPE_RUNNING))
        assertNull(healthActivityType(ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL))
    }

    @Test
    fun `names the activities the app knows`() {
        val expected = mapOf(
            ExerciseSessionRecord.EXERCISE_TYPE_WALKING to "walk",
            ExerciseSessionRecord.EXERCISE_TYPE_HIKING to "hike",
            ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY to "cycle",
            ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER to "swim",
            ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE to "row",
            ExerciseSessionRecord.EXERCISE_TYPE_ELLIPTICAL to "elliptical",
            ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING to "stairs",
            ExerciseSessionRecord.EXERCISE_TYPE_SKIING to "downhillSki",
            ExerciseSessionRecord.EXERCISE_TYPE_SNOWBOARDING to "snowboard",
            ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING to "strength",
            ExerciseSessionRecord.EXERCISE_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING to "hiit",
            ExerciseSessionRecord.EXERCISE_TYPE_STRETCHING to "yoga",
            ExerciseSessionRecord.EXERCISE_TYPE_PILATES to "pilates",
            ExerciseSessionRecord.EXERCISE_TYPE_DANCING to "dance",
            ExerciseSessionRecord.EXERCISE_TYPE_ROCK_CLIMBING to "climbing",
            ExerciseSessionRecord.EXERCISE_TYPE_SURFING to "paddle",
            ExerciseSessionRecord.EXERCISE_TYPE_ICE_HOCKEY to "teamSport",
            ExerciseSessionRecord.EXERCISE_TYPE_TABLE_TENNIS to "racketSport",
        )
        for ((type, name) in expected) assertEquals(name, healthActivityType(type))
    }

    @Test
    fun `every other type is kept as other`() {
        val others = listOf(
            ExerciseSessionRecord.EXERCISE_TYPE_OTHER_WORKOUT,
            ExerciseSessionRecord.EXERCISE_TYPE_GOLF,
            ExerciseSessionRecord.EXERCISE_TYPE_MARTIAL_ARTS,
            -1,
            9999,
        )
        for (type in others) assertEquals("other", healthActivityType(type))
    }
}
