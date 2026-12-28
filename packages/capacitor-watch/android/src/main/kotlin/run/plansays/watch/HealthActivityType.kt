package run.plansays.watch

import androidx.health.connect.client.records.ExerciseSessionRecord

// Plan Says Run's activity type for a session of Health Connect; null for a run. As activityType of the
// iPhone: every type not named here is `other`, so one added later is kept and never dropped
internal fun healthActivityType(type: Int): String? = when (type) {
    ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
    ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL -> null
    ExerciseSessionRecord.EXERCISE_TYPE_WALKING,
    ExerciseSessionRecord.EXERCISE_TYPE_WHEELCHAIR -> "walk"
    ExerciseSessionRecord.EXERCISE_TYPE_HIKING -> "hike"
    ExerciseSessionRecord.EXERCISE_TYPE_BIKING,
    ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY -> "cycle"
    ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER,
    ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL -> "swim"
    ExerciseSessionRecord.EXERCISE_TYPE_ROWING,
    ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE -> "row"
    ExerciseSessionRecord.EXERCISE_TYPE_ELLIPTICAL -> "elliptical"
    ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING,
    ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING_MACHINE -> "stairs"
    // Health Connect doesn't tell cross-country skiing apart
    ExerciseSessionRecord.EXERCISE_TYPE_SKIING -> "downhillSki"
    ExerciseSessionRecord.EXERCISE_TYPE_SNOWBOARDING -> "snowboard"
    ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING,
    ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING,
    ExerciseSessionRecord.EXERCISE_TYPE_CALISTHENICS -> "strength"
    ExerciseSessionRecord.EXERCISE_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING,
    ExerciseSessionRecord.EXERCISE_TYPE_BOOT_CAMP,
    ExerciseSessionRecord.EXERCISE_TYPE_BOXING -> "hiit"
    ExerciseSessionRecord.EXERCISE_TYPE_YOGA,
    ExerciseSessionRecord.EXERCISE_TYPE_STRETCHING,
    ExerciseSessionRecord.EXERCISE_TYPE_GUIDED_BREATHING -> "yoga"
    ExerciseSessionRecord.EXERCISE_TYPE_PILATES -> "pilates"
    ExerciseSessionRecord.EXERCISE_TYPE_DANCING -> "dance"
    ExerciseSessionRecord.EXERCISE_TYPE_ROCK_CLIMBING -> "climbing"
    ExerciseSessionRecord.EXERCISE_TYPE_PADDLING,
    ExerciseSessionRecord.EXERCISE_TYPE_SAILING,
    ExerciseSessionRecord.EXERCISE_TYPE_SURFING -> "paddle"
    ExerciseSessionRecord.EXERCISE_TYPE_SOCCER,
    ExerciseSessionRecord.EXERCISE_TYPE_BASKETBALL,
    ExerciseSessionRecord.EXERCISE_TYPE_FOOTBALL_AMERICAN,
    ExerciseSessionRecord.EXERCISE_TYPE_FOOTBALL_AUSTRALIAN,
    ExerciseSessionRecord.EXERCISE_TYPE_RUGBY,
    ExerciseSessionRecord.EXERCISE_TYPE_ICE_HOCKEY,
    ExerciseSessionRecord.EXERCISE_TYPE_ROLLER_HOCKEY,
    ExerciseSessionRecord.EXERCISE_TYPE_HANDBALL,
    ExerciseSessionRecord.EXERCISE_TYPE_VOLLEYBALL,
    ExerciseSessionRecord.EXERCISE_TYPE_WATER_POLO,
    ExerciseSessionRecord.EXERCISE_TYPE_BASEBALL,
    ExerciseSessionRecord.EXERCISE_TYPE_SOFTBALL,
    ExerciseSessionRecord.EXERCISE_TYPE_CRICKET -> "teamSport"
    ExerciseSessionRecord.EXERCISE_TYPE_TENNIS,
    ExerciseSessionRecord.EXERCISE_TYPE_BADMINTON,
    ExerciseSessionRecord.EXERCISE_TYPE_SQUASH,
    ExerciseSessionRecord.EXERCISE_TYPE_RACQUETBALL,
    ExerciseSessionRecord.EXERCISE_TYPE_TABLE_TENNIS -> "racketSport"
    else -> "other"
}
