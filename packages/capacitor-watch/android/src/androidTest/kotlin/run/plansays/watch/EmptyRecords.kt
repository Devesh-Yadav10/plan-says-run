package run.plansays.watch

import android.content.Context
import android.health.connect.HealthConnectException
import android.health.connect.HealthConnectManager
import android.health.connect.InsertRecordsResponse
import android.health.connect.datatypes.DistanceRecord
import android.health.connect.datatypes.ElevationGainedRecord
import android.health.connect.datatypes.ExerciseSessionRecord
import android.health.connect.datatypes.ExerciseSessionType
import android.health.connect.datatypes.Metadata
import android.health.connect.datatypes.Record
import android.health.connect.datatypes.units.Length
import android.os.OutcomeReceiver
import java.time.Instant
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit

// Records that end when they begin, which other apps can write and the library can't make. Apart from the
// tests, as Android 13 and older don't have these classes
internal object EmptyRecords {
    private val metadata get() = Metadata.Builder().build()

    fun session(context: Context, at: Instant) = write(
        context,
        ExerciseSessionRecord.Builder(metadata, at, at, ExerciseSessionType.EXERCISE_SESSION_TYPE_RUNNING).build(),
    )

    fun distanceAndClimb(context: Context, at: Instant) = write(
        context,
        DistanceRecord.Builder(metadata, at, at, Length.fromMeters(0.0)).build(),
        ElevationGainedRecord.Builder(metadata, at, at, Length.fromMeters(0.0)).build(),
    )

    private fun write(context: Context, vararg records: Record) {
        val done = CompletableFuture<Unit>()
        context.getSystemService(HealthConnectManager::class.java).insertRecords(
            records.toList(),
            Runnable::run,
            object : OutcomeReceiver<InsertRecordsResponse, HealthConnectException> {
                override fun onResult(result: InsertRecordsResponse) {
                    done.complete(Unit)
                }

                override fun onError(error: HealthConnectException) {
                    done.completeExceptionally(error)
                }
            },
        )
        done.get(30, TimeUnit.SECONDS)
    }
}
