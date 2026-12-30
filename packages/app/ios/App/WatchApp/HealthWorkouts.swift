import HealthKit
import TreadmillRun
import os

// Records in Apple Health with a workout session. The distance is only ours: the watch's own estimate is off
@MainActor
final class HealthWorkouts: NSObject, WorkoutStore {
    private struct NoSession: Error {}

    var onChange: ((WorkoutChange) -> Void)?
    var onPress: ((Data) -> Void)?

    private let health = HKHealthStore()
    private var session: HKWorkoutSession?
    private var builder: HKLiveWorkoutBuilder?
    private var hasEndedCollection = false

    private static var configuration: HKWorkoutConfiguration {
        let configuration = HKWorkoutConfiguration()
        configuration.activityType = .running
        configuration.locationType = .indoor
        return configuration
    }

    func allowAccess() async throws { try await HealthAccess.ask(health) }

    // MARK: Session

    func begin(at start: Date) async throws {
        let session = try HKWorkoutSession(healthStore: health, configuration: Self.configuration)
        let builder = attach(session)
        session.startActivity(with: start)
        do {
            try await builder.beginCollection(at: start)
        } catch {
            dropSession()
            throw error
        }
    }

    func recoverSession() async throws -> RecoveredSession? {
        guard let session = try await health.recoverActiveWorkoutSession() else { return nil }
        let builder = attach(session)
        return RecoveredSession(
            writtenUntil: builder.statistics(for: HealthAccess.distance)?.mostRecentQuantityDateInterval()?.end,
            isPaused: session.state == .paused,
            pauses: builder.workoutEvents.compactMap { event in
                switch event.type {
                case .pause: (true, event.dateInterval.start)
                case .resume: (false, event.dateInterval.start)
                default: nil
                }
            },
            endedAt: session.state == .stopped || session.state == .ended ? session.endDate ?? .now : nil)
    }

    private func attach(_ session: HKWorkoutSession) -> HKLiveWorkoutBuilder {
        let builder = session.associatedWorkoutBuilder()
        let source = HKLiveWorkoutDataSource(healthStore: health, workoutConfiguration: session.workoutConfiguration)
        source.disableCollection(for: HealthAccess.distance)
        source.disableCollection(for: HKQuantityType(.runningSpeed))
        builder.dataSource = source
        session.delegate = self
        builder.delegate = self
        self.session = session
        self.builder = builder
        hasEndedCollection = false
        return builder
    }

    func pause() { session?.pause() }
    func resume() { session?.resume() }

    func dropSession() {
        session?.end()
        builder?.discardWorkout()
        forgetSession()
    }

    private func forgetSession() {
        session = nil
        builder = nil
    }

    // MARK: Distance

    func add(_ pieces: [Piece], of run: UUID) async throws {
        guard let builder else { throw NoSession() }
        try await builder.addSamples(samples(pieces, of: run))
    }

    private func samples(_ pieces: [Piece], of run: UUID) -> [HKSample] {
        pieces.map {
            HKQuantitySample(
                type: HealthAccess.distance, quantity: HKQuantity(unit: .meter(), doubleValue: $0.metres),
                start: $0.start, end: $0.end, metadata: [HKMetadataKeyExternalUUID: run.uuidString])
        }
    }

    // Only what this app wrote for this run
    private func own(_ run: UUID) -> NSPredicate {
        NSCompoundPredicate(andPredicateWithSubpredicates: [
            HKQuery.predicateForObjects(from: .default()),
            HKQuery.predicateForObjects(withMetadataKey: HKMetadataKeyExternalUUID, allowedValues: [run.uuidString]),
        ])
    }

    func deleteDistance(of run: UUID) async throws {
        do {
            _ = try await health.deleteObjects(of: HealthAccess.distance, predicate: own(run))
        } catch HKError.errorNoData {}
    }

    // MARK: Saving

    func save(_ log: RunRecordLog, until end: Date) async throws {
        guard let session, let builder else { throw NoSession() }
        if !hasEndedCollection {
            session.stopActivity(with: .now)
            // The last heart rate and energy come before it has stopped
            for _ in 0..<20 where session.state != .stopped && session.state != .ended {
                try await Task.sleep(for: .milliseconds(100))
            }
            try await builder.addMetadata(metadata(log, until: end))
            try await builder.endCollection(at: end)
            hasEndedCollection = true
        }
        // Gives no workout and no error when the watch is locked, but has saved it
        _ = try await builder.finishWorkout()
        session.end()
        forgetSession()
    }

    func saveWithoutSession(_ log: RunRecordLog, until end: Date) async throws {
        try await deleteDistance(of: log.id)
        let builder = HKWorkoutBuilder(healthStore: health, configuration: Self.configuration, device: .local())
        do {
            let pieces = log.pieces(from: log.start, to: end)
            try await builder.beginCollection(at: log.start)
            try await builder.addSamples(samples(pieces, of: log.id))
            let pauses = Self.pauses(pieces, until: end)
            if !pauses.isEmpty { try await builder.addWorkoutEvents(pauses) }
            try await builder.addMetadata(metadata(log, until: end))
            try await builder.endCollection(at: end)
            _ = try await builder.finishWorkout()
        } catch {
            builder.discardWorkout()
            throw error
        }
    }

    // Pauses are where no distance was run
    private static func pauses(_ pieces: [Piece], until end: Date) -> [HKWorkoutEvent] {
        let starts = pieces.dropFirst().map(\.start) + [end]
        return zip(pieces, starts).filter { $1.timeIntervalSince($0.end) > 0.001 }.flatMap { piece, next in
            [(HKWorkoutEventType.pause, piece.end), (.resume, next)].map {
                HKWorkoutEvent(type: $0.0, dateInterval: DateInterval(start: $0.1, duration: 0), metadata: nil)
            }
        }
    }

    private func metadata(_ log: RunRecordLog, until end: Date) throws -> [String: Any] {
        [
            HKMetadataKeyIndoorWorkout: true,
            HKMetadataKeyExternalUUID: log.id.uuidString,
            LinkKey.metadata: try RunLink(log, at: end).text(),
        ]
    }

    func discard(_ run: UUID) async throws {
        dropSession()
        try await deleteDistance(of: run)
    }

    // MARK: Saved runs

    // Only this app's workouts, and all it saves itself carry the id of their run
    func deleteLeftover(from start: Date) async throws -> Bool {
        let near = HKQuery.predicateForSamples(withStart: start.addingTimeInterval(-1), end: nil)
        let own = NSCompoundPredicate(andPredicateWithSubpredicates: [near, HKQuery.predicateForObjects(from: .default())])
        let found = try await HKSampleQueryDescriptor(predicates: [.workout(own)], sortDescriptors: []).result(for: health)
        let leftovers = found.filter {
            abs($0.startDate.timeIntervalSince(start)) < 1 && $0.metadata?[HKMetadataKeyExternalUUID] == nil
        }
        if !leftovers.isEmpty { try await health.delete(leftovers) }
        return !leftovers.isEmpty
    }

    private func workout(_ run: UUID) async throws -> HKWorkout? {
        try await HKSampleQueryDescriptor(predicates: [.workout(own(run))], sortDescriptors: [], limit: 1)
            .result(for: health).first
    }

    func hasSaved(_ run: UUID) async throws -> Bool { try await workout(run) != nil }

    func rate(_ effort: Int, of run: UUID) async throws {
        guard let workout = try await workout(run) else { throw HKError(.errorNoData) }
        let sample = HKQuantitySample(
            type: HealthAccess.effort, quantity: HKQuantity(unit: .appleEffortScore(), doubleValue: Double(effort)),
            start: workout.startDate, end: workout.endDate)
        try await health.relateWorkoutEffortSample(sample, with: workout, activity: nil)
    }

    fileprivate func tell(_ change: WorkoutChange, from session: HKWorkoutSession) {
        if session === self.session { onChange?(change) }
    }
}

// The iPhone gets the session too, as long as it lasts
extension HealthWorkouts: PhoneChannel {
    func open() async throws {
        guard let session else { throw NoSession() }
        try await session.startMirroringToCompanionDevice()
    }

    func send(_ data: Data) async throws {
        guard let session else { throw NoSession() }
        try await session.sendToRemoteWorkoutSession(data: data)
    }
}

extension HealthWorkouts: HKWorkoutSessionDelegate {
    nonisolated func workoutSession(_ session: HKWorkoutSession, didReceiveDataFromRemoteWorkoutSession data: [Data]) {
        DispatchQueue.main.async { data.forEach { self.onPress?($0) } }
    }

    // The next message fails, and that opens the way again
    nonisolated func workoutSession(_ session: HKWorkoutSession, didDisconnectFromRemoteDeviceWithError error: (any Error)?) {
        Logger(subsystem: "run.plansays.app.watchkitapp", category: "health")
            .info("the phone was disconnected: \(String(describing: error), privacy: .public)")
    }

    nonisolated func workoutSession(
        _ session: HKWorkoutSession, didChangeTo to: HKWorkoutSessionState, from: HKWorkoutSessionState, date: Date
    ) {
        let change: WorkoutChange
        switch to {
        case .paused: change = .paused(date)
        case .running where from == .paused: change = .resumed(date)
        case .stopped, .ended: change = .ended(date)
        default: return
        }
        // Not a Task: these have to stay in order
        DispatchQueue.main.async { self.tell(change, from: session) }
    }

    nonisolated func workoutSession(_ session: HKWorkoutSession, didFailWithError error: any Error) {
        // The change to ended follows, with the time when it really happened
        Logger(subsystem: "run.plansays.app.watchkitapp", category: "health")
            .error("session failed: \(error, privacy: .public)")
    }
}

extension HealthWorkouts: HKLiveWorkoutBuilderDelegate {
    nonisolated func workoutBuilderDidCollectEvent(_ builder: HKLiveWorkoutBuilder) {}

    nonisolated func workoutBuilder(_ builder: HKLiveWorkoutBuilder, didCollectDataOf types: Set<HKSampleType>) {
        guard types.contains(HealthAccess.heartRate),
            let rate = builder.statistics(for: HealthAccess.heartRate)?.mostRecentQuantity()?
                .doubleValue(for: .count().unitDivided(by: .minute()))
        else { return }
        DispatchQueue.main.async { if builder === self.builder { self.onChange?(.heartRate(rate)) } }
    }
}
