package run.plansays.watch

import android.content.Context
import android.health.connect.HealthConnectException
import android.health.connect.HealthConnectManager
import android.health.connect.ReadRecordsRequestUsingFilters
import android.health.connect.ReadRecordsResponse
import android.health.connect.TimeInstantRangeFilter
import android.health.connect.changelog.ChangeLogsRequest
import android.health.connect.changelog.ChangeLogsResponse
import android.health.connect.datatypes.DataOrigin
import android.health.connect.datatypes.DistanceRecord
import android.health.connect.datatypes.ElevationGainedRecord
import android.health.connect.datatypes.ExerciseSessionRecord
import android.health.connect.datatypes.Record
import android.os.Build
import android.os.OutcomeReceiver
import android.os.RemoteException
import androidx.annotation.RequiresApi
import java.time.Instant
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.coroutines.suspendCoroutine

internal data class SessionTime(val id: String, val span: Span)

// Health Connect without its library, for what that can't give. Android takes a workout, a distance and a
// climb that end when they begin; the library refuses them, and with them all it read or was told together
internal interface PlatformHealth {
    // Of every workout that began at that time or later
    fun sessionTimes(from: Instant): List<SessionTime>

    // Of one app, page by page
    fun distance(times: Span, packageName: String): Sequence<List<DistancePiece>>

    fun climbs(times: Span, packageName: String): Sequence<List<DistancePiece>>

    fun deletions(token: String): DeletionPage
}

// null: up to Android 13 Health Connect is an app, which only the library can ask
internal fun platformHealth(context: Context, turn: Turn): PlatformHealth? =
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) null
    else PlatformHealthReader(context.getSystemService(HealthConnectManager::class.java), turn)

@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
private class PlatformHealthReader(private val manager: HealthConnectManager, private val turn: Turn) : PlatformHealth {
    override fun sessionTimes(from: Instant) = pages(ExerciseSessionRecord::class.java, from).flatMap { page ->
        page.map { SessionTime(it.metadata.id, Span(it.startTime, it.endTime)) }
    }.toList()

    override fun distance(times: Span, packageName: String) =
        pages(DistanceRecord::class.java, times.start, times.end, packageName).map { page ->
            page.map { DistancePiece(Span(it.startTime, it.endTime), it.distance.inMeters) }
        }

    override fun climbs(times: Span, packageName: String) =
        pages(ElevationGainedRecord::class.java, times.start, times.end, packageName).map { page ->
            page.map { DistancePiece(Span(it.startTime, it.endTime), it.elevation.inMeters) }
        }

    private fun <T : Record> pages(
        type: Class<T>,
        from: Instant,
        to: Instant? = null,
        packageName: String? = null,
    ): Sequence<List<T>> = sequence {
        val times = TimeInstantRangeFilter.Builder().setStartTime(from).setEndTime(to).build()
        var next = -1L
        do {
            val request = ReadRecordsRequestUsingFilters.Builder(type).setTimeRangeFilter(times)
            packageName?.let { request.addDataOrigins(DataOrigin.Builder().setPackageName(it).build()) }
            if (next != -1L) request.setPageToken(next)
            val answer = ask<ReadRecordsResponse<T>> { manager.readRecords(request.build(), Runnable::run, it) }
            yield(answer.records)
            next = answer.nextPageToken
        } while (next != -1L)
    }

    override fun deletions(token: String): DeletionPage {
        val answer = ask<ChangeLogsResponse> {
            manager.getChangeLogs(ChangeLogsRequest.Builder(token).build(), Runnable::run, it)
        }
        val ids = answer.deletedLogs.map { it.deletedRecordId }
        return DeletionPage(ids, answer.nextChangesToken, answer.hasMorePages())
    }

    private fun <T> ask(question: (OutcomeReceiver<T, HealthConnectException>) -> Unit): T = turn.wait {
        suspendCoroutine { answer ->
            question(
                object : OutcomeReceiver<T, HealthConnectException> {
                    override fun onResult(result: T) = answer.resume(result)

                    override fun onError(error: HealthConnectException) = answer.resumeWithException(asLibrary(error))
                },
            )
        }
    }
}

// The errors as the library gives them
@RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
private fun asLibrary(error: HealthConnectException): Exception = when (error.errorCode) {
    HealthConnectException.ERROR_REMOTE -> RemoteException(error.message)
    HealthConnectException.ERROR_SECURITY -> SecurityException(error)
    else -> IllegalStateException(error)
}
