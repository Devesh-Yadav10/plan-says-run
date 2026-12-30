import Foundation
import TreadmillRun
@testable import WatchApp

struct HealthDown: Error {}

// Health as the recorder sees it, in memory. What was added stays when the app "crashes"
final class FakeWorkouts: WorkoutStore {
    struct Saved: Equatable {
        let run: UUID
        let end: Date
        let link: RunLink
        let metres: Double
        let isWithoutSession: Bool
    }

    var onChange: ((WorkoutChange) -> Void)?
    var isAllowed = true
    var failsToBegin = false
    var failsToAdd = false
    var failsToSave = false
    var failsToSaveSession = false
    var failsToRead = false
    var failsToDelete = false
    var failsToRecover = 0 // times
    var hidesWhatIsWritten = false
    private(set) var hasSession = false
    private(set) var isPaused = false
    private(set) var pauses: [(isPaused: Bool, at: Date)] = []
    private(set) var sessionEnd: Date?
    private(set) var pieces: [Piece] = []
    private(set) var saved: [Saved] = []
    private(set) var ratings: [Int] = []

    var metres: Double { pieces.reduce(0) { $0 + $1.metres } }

    func allowAccess() async throws { if !isAllowed { throw HealthAccess.Denied() } }

    func begin(at start: Date) async throws {
        if failsToBegin { throw HealthDown() }
        hasSession = true
    }

    func recoverSession() async throws -> RecoveredSession? {
        if failsToRecover > 0 {
            failsToRecover -= 1
            throw HealthDown()
        }
        guard hasSession else { return nil }
        return RecoveredSession(
            writtenUntil: hidesWhatIsWritten ? nil : pieces.last?.end, isPaused: isPaused, pauses: pauses, endedAt: sessionEnd)
    }

    func add(_ pieces: [Piece], of run: UUID) async throws {
        await Task.yield()
        if failsToAdd { throw HealthDown() }
        self.pieces += pieces
    }

    func pause() { isPaused = true }
    func resume() { isPaused = false }

    func save(_ log: RunRecordLog, until end: Date) async throws {
        if failsToSave || failsToSaveSession { throw HealthDown() }
        saved.append(.init(run: log.id, end: end, link: RunLink(log, at: end), metres: metres, isWithoutSession: false))
        hasSession = false
    }

    func saveWithoutSession(_ log: RunRecordLog, until end: Date) async throws {
        if failsToSave { throw HealthDown() }
        pieces = log.pieces(from: log.start, to: end)
        saved.append(.init(run: log.id, end: end, link: RunLink(log, at: end), metres: metres, isWithoutSession: true))
    }

    func hasSaved(_ run: UUID) async throws -> Bool {
        if failsToRead { throw HealthDown() }
        return saved.contains { $0.run == run }
    }

    func rate(_ effort: Int, of run: UUID) async throws { ratings.append(effort) }

    var onDiscard: (() -> Void)?

    func discard(_ run: UUID) async throws {
        onDiscard?()
        hasSession = false
        try await deleteDistance(of: run)
    }

    private(set) var deleted: [UUID] = [] // the runs whose distance was

    func deleteDistance(of run: UUID) async throws {
        if failsToDelete { throw HealthDown() }
        deleted.append(run)
        pieces = []
    }

    var leftover: Date? // the start of a workout that the system saved

    func deleteLeftover(from start: Date) async throws -> Bool {
        guard leftover == start else { return false }
        leftover = nil
        return true
    }

    func dropSession() { hasSession = false }

    func reset() async {
        pieces = []
        saved = []
        pauses = []
        isPaused = false
        hasSession = false
    }

    // The battery died, or the system gave the session up
    func loseSession() { hasSession = false }

    func pauseFromOutside(_ paused: Bool, at time: Date) {
        isPaused = paused
        pauses.append((paused, time))
        onChange?(paused ? .paused(time) : .resumed(time))
    }

    // The session tells about every pause, also about our own
    func echo(_ paused: Bool, at time: Date) { onChange?(paused ? .paused(time) : .resumed(time)) }

    func endFromOutside(at time: Date) {
        sessionEnd = time
        onChange?(.ended(time))
    }
}
