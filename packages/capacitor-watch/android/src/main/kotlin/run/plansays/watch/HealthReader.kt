package run.plansays.watch

import android.content.Context
import android.content.pm.PackageManager.NameNotFoundException
import android.health.connect.HealthConnectException
import android.os.Build
import android.os.RemoteException
import android.util.Log
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.HealthConnectFeatures
import androidx.health.connect.client.changes.DeletionChange
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ElevationGainedRecord
import androidx.health.connect.client.records.ExerciseSegment
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HeartRateRecord
import androidx.health.connect.client.records.Record
import androidx.health.connect.client.records.SpeedRecord
import androidx.health.connect.client.records.metadata.DataOrigin
import androidx.health.connect.client.request.ChangesTokenRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import java.time.Duration
import java.time.Instant
import java.util.concurrent.CancellationException
import java.util.concurrent.TimeoutException

internal const val HEALTH_APP = "com.google.android.apps.healthdata"

// A record can begin before the session it belongs to
private val BEFORE_SESSION: Duration = Duration.ofHours(1)

// Of one kind in one session, which goes without that kind above it. A day with one each second has 86,400
private const val MOST_VALUES = 200_000

// Whether the phone has Health Connect. INSTALL and UPDATE: it is an app there, up to Android 13
internal enum class PhoneHealth(val word: String) {
    READY("ready"),
    INSTALL("install"),
    UPDATE("update"),
    UNAVAILABLE("unavailable"),
}

internal enum class HealthGrant(val word: String, val permission: String) {
    RUNS("runs", HealthPermission.getReadPermission(ExerciseSessionRecord::class)),
    DISTANCE("distance", HealthPermission.getReadPermission(DistanceRecord::class)),
    HEART_RATE("heartRate", HealthPermission.getReadPermission(HeartRateRecord::class)),
    SPEED("speed", HealthPermission.getReadPermission(SpeedRecord::class)),
    ELEVATION("elevation", HealthPermission.getReadPermission(ElevationGainedRecord::class)),
    BACKGROUND("background", HealthPermission.PERMISSION_READ_HEALTH_DATA_IN_BACKGROUND),
    HISTORY("history", HealthPermission.PERMISSION_READ_HEALTH_DATA_HISTORY),
}

internal data class DeletionPage(val ids: List<String>, val next: String, val hasMore: Boolean)

internal interface HealthSource {
    val phone: PhoneHealth

    // Whether Android can be asked for HISTORY, which older versions of Health Connect don't have
    val offersHistory: Boolean

    // The same for BACKGROUND
    val offersBackground: Boolean

    fun granted(): Set<HealthGrant>

    // Of every kind of exercise, that began at that time or later
    fun sessions(from: Instant): List<HealthSession>

    // Of the session's own app, and only what is granted
    fun data(session: HealthSession, granted: Set<HealthGrant>): SessionData

    // For the sessions deleted from now on
    fun newToken(): String

    // null: the token has expired
    fun deletions(token: String): DeletionPage?

    // Whether revoke works at once. From Android 14 on it only marks the permissions, for good, and takes
    // them away once the app has ended or was off the screen for a minute
    val revokesAtOnce: Boolean

    fun revoke()

    fun nameOf(packageName: String): String?
}

// Whether the next run would fail as well: a lost permission, no answer, or too many requests
internal fun isAboutAll(error: Exception): Boolean =
    error is SecurityException || error is CancellationException || isUsedUp(error)

// Whether the time is over, Health Connect failed or there were too many requests. One session can cause it
internal fun isUsedUp(error: Exception): Boolean =
    error is TimeoutException || error is RemoteException || isQuota(error)

// Android tells it only by its code or its text
private fun isQuota(error: Exception): Boolean {
    val cause = error.cause
    val isLimit = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
        cause is HealthConnectException && cause.errorCode == HealthConnectException.ERROR_RATE_LIMIT_EXCEEDED
    return isLimit || error.message.orEmpty().contains("quota", ignoreCase = true)
}

internal class HealthReader(
    private val context: Context,
    private val turn: Turn,
    platform: () -> PlatformHealth? = { platformHealth(context, turn) },
    connect: () -> HealthConnectClient = { HealthConnectClient.getOrCreate(context) },
) : HealthSource {
    private val client by lazy(connect)
    private val platform by lazy(platform)

    override val phone: PhoneHealth
        get() = when (HealthConnectClient.getSdkStatus(context)) {
            HealthConnectClient.SDK_AVAILABLE -> PhoneHealth.READY
            HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED ->
                if (isInstalled(HEALTH_APP)) PhoneHealth.UPDATE else PhoneHealth.INSTALL
            else -> PhoneHealth.UNAVAILABLE
        }

    private fun isInstalled(packageName: String) = try {
        context.packageManager.getPackageInfo(packageName, 0)
        true
    } catch (_: NameNotFoundException) {
        false
    }

    override val offersHistory get() = offers(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_HISTORY)

    override val offersBackground get() = offers(HealthConnectFeatures.FEATURE_READ_HEALTH_DATA_IN_BACKGROUND)

    private fun offers(feature: Int) =
        client.features.getFeatureStatus(feature) == HealthConnectFeatures.FEATURE_STATUS_AVAILABLE

    override fun granted(): Set<HealthGrant> {
        val granted = turn.wait { client.permissionController.getGrantedPermissions() }
        return HealthGrant.entries.filter { it.permission in granted }.toSet()
    }

    override fun sessions(from: Instant): List<HealthSession> = try {
        sessions(TimeRangeFilter.after(from))
    } catch (e: IllegalArgumentException) {
        sessionsBetweenEmpty(withoutLibrary(e).sessionTimes(from))
    }

    private fun sessions(times: TimeRangeFilter): List<HealthSession> = buildList {
        eachPage<ExerciseSessionRecord>(times) { page -> page.mapTo(this, ::sessionOf) }
    }

    // The library fails for every session it reads together with one that ends when it begins, so it reads
    // only the times between those, and by its id one that began with one of them
    private fun sessionsBetweenEmpty(all: List<SessionTime>): List<HealthSession> {
        val (empty, whole) = all.partition { it.span.end <= it.span.start }
        val gaps = empty.map { it.span.start }.distinct().sorted()
        val (beside, apart) = whole.partition { it.span.start in gaps }
        val between = apart.map { it.span.start }.groupBy { gaps.binarySearch(it) }.values.flatMap { starts ->
            sessions(TimeRangeFilter.between(starts.min(), starts.max() + Duration.ofMillis(1)))
        }
        val single = beside.map { session ->
            sessionOf(turn.wait { client.readRecord(ExerciseSessionRecord::class, session.id) }.record)
        }
        return (between + single).distinctBy { it.id }
    }

    // error: of the library, which can't make every record that Android holds
    private fun withoutLibrary(error: IllegalArgumentException): PlatformHealth {
        Log.w("HealthReader", "The library can't read a record")
        return platform ?: throw error
    }

    override fun data(session: HealthSession, granted: Set<HealthGrant>) = SessionData(
        distance = pieces(session, PlatformHealth::distance) {
            values<DistanceRecord, _>(session, HealthGrant.DISTANCE in granted) {
                listOf(DistancePiece(Span(it.startTime, it.endTime), it.distance.inMeters))
            }
        },
        speed = values<SpeedRecord, _>(session, HealthGrant.SPEED in granted) { record ->
            record.samples.map { SpeedSample(it.time, it.speed.inMetersPerSecond) }
        },
        heart = values<HeartRateRecord, _>(session, HealthGrant.HEART_RATE in granted) { record ->
            record.samples.map { HeartBeat(it.time, it.beatsPerMinute) }
        },
        climbs = pieces(session, PlatformHealth::climbs) {
            values<ElevationGainedRecord, _>(session, HealthGrant.ELEVATION in granted) {
                listOf(DistancePiece(Span(it.startTime, it.endTime), it.elevation.inMeters))
            }
        },
    )

    private fun pieces(
        session: HealthSession,
        pagesOf: PlatformHealth.(Span, String) -> Sequence<List<DistancePiece>>,
        read: () -> List<DistancePiece>,
    ): List<DistancePiece> = try {
        read()
    } catch (e: IllegalArgumentException) {
        allOf(withoutLibrary(e).pagesOf(timesOf(session), session.packageName))
    }

    private fun allOf(pages: Sequence<List<DistancePiece>>): List<DistancePiece> {
        val pieces = mutableListOf<DistancePiece>()
        for (page in pages) {
            pieces += page
            if (isTooMuch(pieces.size)) return emptyList()
        }
        return pieces
    }

    private fun timesOf(session: HealthSession) = Span(session.span.start - BEFORE_SESSION, session.span.end)

    private fun isTooMuch(values: Int): Boolean {
        if (values <= MOST_VALUES) return false
        Log.w("HealthReader", "A session has too much data of one kind")
        return true
    }

    private inline fun <reified T : Record, V> values(
        session: HealthSession,
        isGranted: Boolean,
        valuesOf: (T) -> List<V>,
    ): List<V> {
        if (!isGranted) return emptyList()
        val times = timesOf(session).let { TimeRangeFilter.between(it.start, it.end) }
        val values = mutableListOf<V>()
        var records = 0
        eachPage<T>(times, setOf(DataOrigin(session.packageName))) { page ->
            records += page.size
            page.forEach { values += valuesOf(it) }
            if (isTooMuch(maxOf(records, values.size))) return emptyList()
        }
        return values
    }

    // No origins: of every app
    private inline fun <reified T : Record> eachPage(
        times: TimeRangeFilter,
        origins: Set<DataOrigin> = emptySet(),
        use: (List<T>) -> Unit,
    ) {
        var next: String? = null
        do {
            val request = ReadRecordsRequest(T::class, times, origins, pageToken = next)
            val answer = turn.wait { client.readRecords(request) }
            use(answer.records)
            next = answer.pageToken
        } while (!next.isNullOrEmpty())
    }

    override fun newToken(): String =
        turn.wait { client.getChangesToken(ChangesTokenRequest(setOf(ExerciseSessionRecord::class))) }

    override fun deletions(token: String): DeletionPage? {
        val answer = try {
            turn.wait { client.getChanges(token) }
        } catch (e: IllegalArgumentException) {
            return withoutLibrary(e).deletions(token)
        }
        if (answer.changesTokenExpired) return null
        val ids = answer.changes.filterIsInstance<DeletionChange>().map { it.recordId }
        return DeletionPage(ids, answer.nextChangesToken, answer.hasMore)
    }

    override val revokesAtOnce get() = Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE

    override fun revoke() = turn.wait { client.permissionController.revokeAllPermissions() }

    override fun nameOf(packageName: String): String? = try {
        val packages = context.packageManager
        packages.getApplicationLabel(packages.getApplicationInfo(packageName, 0)).toString()
    } catch (_: NameNotFoundException) {
        null
    }
}

private fun sessionOf(record: ExerciseSessionRecord) = HealthSession(
    id = record.metadata.id,
    span = Span(record.startTime, record.endTime),
    endOffset = record.endZoneOffset,
    type = record.exerciseType,
    packageName = record.metadata.dataOrigin.packageName,
    pauses = record.segments
        .filter { it.segmentType == ExerciseSegment.EXERCISE_SEGMENT_TYPE_PAUSE }
        .map { Span(it.startTime, it.endTime) },
    laps = record.laps.map { HealthLap(Span(it.startTime, it.endTime), it.length?.inMeters) },
)
