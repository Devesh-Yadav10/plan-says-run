import Foundation
import TreadmillRun

// What the session says by itself
enum WorkoutChange {
    case paused(Date), resumed(Date), ended(Date), heartRate(Double)
}

// A session that outlived the app
struct RecoveredSession {
    let writtenUntil: Date? // the end of the last distance in it
    let isPaused: Bool
    let pauses: [(isPaused: Bool, at: Date)] // every pause and every going on, in order
    let endedAt: Date?
}

// The HealthKit part of a recording, so that tests can use a fake
@MainActor
protocol WorkoutStore: AnyObject {
    var onChange: ((WorkoutChange) -> Void)? { get set }

    func allowAccess() async throws
    func begin(at start: Date) async throws
    func recoverSession() async throws -> RecoveredSession?
    func add(_ pieces: [Piece], of run: UUID) async throws
    func pause()
    func resume()
    // Can be called again after it failed
    func save(_ log: RunRecordLog, until end: Date) async throws
    // For a run whose session is gone. Replaces the distance already written
    func saveWithoutSession(_ log: RunRecordLog, until end: Date) async throws
    func hasSaved(_ run: UUID) async throws -> Bool
    func rate(_ effort: Int, of run: UUID) async throws
    // Ends the session, if there is one, and deletes the distance written for this run
    func discard(_ run: UUID) async throws
    // Only the distance written for this run
    func deleteDistance(of run: UUID) async throws
    // After a restart the system may save a lost session by itself, a while later. True when there was such a workout
    func deleteLeftover(from start: Date) async throws -> Bool
    // Ends a session that belongs to no run, or whose run is saved
    func dropSession()
}
