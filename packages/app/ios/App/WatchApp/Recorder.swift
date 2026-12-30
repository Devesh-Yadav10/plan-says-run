import Foundation
import Observation
import TreadmillRun
import os

// Records one treadmill run. The log of events is the truth; Health gets the distance worked out from it
@MainActor @Observable
final class Recorder {
    enum Phase {
        case idle, running, saving, discarding, askEffort
        case rescue // a stored run without a session
    }

    // A run is going already, or one is just being taken up again
    struct Busy: Error {}

    private static let writeEveryS = 5.0
    private static let echoWithinS = 3.0
    private static let heartRateLastsS = 20.0
    private static let walkKey = "walkKph"
    private static let leftoversKey = "leftovers"
    private static let undeletedKey = "undeleted"
    private static let leftoverDays = 7.0
    private static let logger = Logger(subsystem: "run.plansays.app.watchkitapp", category: "recorder")

    private(set) var phase = Phase.idle
    private(set) var state: RunState?
    private(set) var heartRate: Double?
    private(set) var didFailToSave = false // the runner can try again
    var plan: RunPlan? { run?.log.plan }
    @ObservationIgnored var onSignal: ((StepSignal) -> Void)?
    @ObservationIgnored var onSaved: ((RunPlan) -> Void)?
    // The run as the phone shows it, every second and at every change. Nothing here waits for the phone
    @ObservationIgnored var onLive: ((LiveMessage) -> Void)?
    @ObservationIgnored var onEnd: ((LiveMessage) async -> Void)? // the session goes after it

    private var run: StoredRun?
    @ObservationIgnored private let store: any WorkoutStore
    @ObservationIgnored private let file: RunFile
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let now: () -> Date
    @ObservationIgnored private let ticksByItself: Bool
    @ObservationIgnored private var isBusy = false // starting or recovering
    @ObservationIgnored private var isSessionPaused = false
    @ObservationIgnored private var asked: [(isPaused: Bool, at: Date)] = [] // of the session, not answered yet
    @ObservationIgnored private var sent = SentMessages()
    @ObservationIgnored private var savedRun: UUID?
    @ObservationIgnored private var heartRateAt = Date.distantPast
    @ObservationIgnored private var lastWrite = Date.distantPast
    @ObservationIgnored private var writing: Task<Void, any Error>?
    @ObservationIgnored private var ending: Task<Void, Never>?
    @ObservationIgnored private var ticking: Task<Void, Never>?

    init(
        store: any WorkoutStore, file: RunFile = .standard, defaults: UserDefaults = .standard,
        now: @escaping () -> Date = { .now }, ticksByItself: Bool = true
    ) {
        self.store = store
        self.file = file
        self.defaults = defaults
        self.now = now
        self.ticksByItself = ticksByItself
        store.onChange = { [weak self] in self?.take($0) }
    }

    // MARK: Start and recover

    func start(_ plan: RunPlan) async throws {
        guard phase == .idle || phase == .askEffort, !isBusy else { throw Busy() }
        isBusy = true
        defer { isBusy = false }
        try await store.allowAccess()
        let time = now()
        let started = StoredRun(log: RunRecordLog(id: UUID(), plan: plan, start: time, walkKph: walkKph(plan.unit)))
        try file.write(started)
        do {
            try await store.begin(at: time)
        } catch {
            deleteFile()
            throw error
        }
        isSessionPaused = false
        go(with: started, lastWrite: time)
    }

    // After a crash, or at launch. Without a stored run there is nothing to do
    func recover() async {
        // The system can come with the session after the run was offered without it
        guard phase == .idle || phase == .rescue, !isBusy else { return }
        isBusy = true
        defer { isBusy = false }
        await deleteLeftovers()
        await deleteUndeleted()
        let stored = readFile()
        let session = await recoverSession()
        guard var stored else {
            if session != nil { store.dropSession() }
            return
        }
        guard let session else {
            if stored.endedAt != nil, await isSaved(stored.log.id) { return saved(stored.log) }
            return offerRescue(stored)
        }
        if let written = session.writtenUntil { stored.writtenUntil = max(stored.writtenUntil, written) }
        // Made in the system while the app was gone. The log ignores those it knows
        for pause in session.pauses where pause.at > stored.aliveUntil {
            stored.log.add(pause.isPaused ? .pause : .resume, at: pause.at)
        }
        isSessionPaused = session.isPaused
        if session.isPaused, stored.log.state(at: now()).phase == .running {
            Self.logger.info("the session pauses and the run doesn't: it goes on")
        }
        go(with: stored, lastWrite: stored.writtenUntil)
        if let end = stored.endedAt ?? session.endedAt { await finishByItself(at: end) }
    }

    private func recoverSession() async -> RecoveredSession? {
        for _ in 0..<2 {
            do { return try await store.recoverSession() } catch {
                Self.logger.error("session not recovered: \(error, privacy: .public)")
                try? await Task.sleep(for: .milliseconds(500))
            }
        }
        return nil
    }

    private func isSaved(_ id: UUID) async -> Bool {
        do { return try await store.hasSaved(id) } catch {
            Self.logger.error("saved runs not readable: \(error, privacy: .public)")
            return false
        }
    }

    private func go(with stored: StoredRun, lastWrite: Date) {
        run = stored
        savedRun = nil
        heartRate = nil
        didFailToSave = false
        sent = SentMessages()
        asked = []
        self.lastWrite = lastWrite
        phase = .running
        state = stored.log.state(at: now())
        tellPhone()
        keepSessionInStep()
        startTicking()
    }

    private func offerRescue(_ stored: StoredRun) {
        let end = rescueEnd(stored)
        let left = stored.log.state(at: end)
        guard left.movingS > 0 else { return deleteFile() }
        run = stored
        state = left
        didFailToSave = false
        phase = .rescue
    }

    // The last moment the run is known to have lasted
    private func rescueEnd(_ stored: StoredRun) -> Date {
        let last = max(stored.writtenUntil, stored.aliveUntil, stored.log.entries.last?.at ?? stored.log.start)
        return stored.endedAt ?? stored.log.countedUntil(last)
    }

    // MARK: During the run

    func add(_ event: RunEvent) {
        guard phase == .running, run?.log.add(event, at: now()) == true else { return }
        runChanged()
    }

    func carryOut(_ command: Command) {
        guard phase == .running, var run else { return }
        let hasChanged = run.log.carryOut(command, at: now(), sent: sent, seen: &run.seen)
        guard run != self.run else { return }
        self.run = run
        guard !hasChanged else { return runChanged() }
        save()
        tellPhone() // or it would wait for the answer
    }

    private func tellPhone() {
        if let onLive, let run { onLive(message(of: run)) }
    }

    private func tellPhoneTheEnd(_ ended: LiveMessage.Ended) async {
        if let onEnd, let run { await onEnd(message(of: run, ended)) }
    }

    // At the end the phone shows no heart rate any more
    private func message(of run: StoredRun, _ ended: LiveMessage.Ended? = nil) -> LiveMessage {
        let time = now()
        return LiveMessage(
            run.log, number: sent.next(at: time, since: run.log.start), at: run.endedAt ?? time,
            heartRate: ended == nil ? heartRate : nil, seen: run.seen, ended: ended)
    }

    func tick() {
        guard phase == .running else { return }
        // An old one would look like the current one
        if heartRate != nil, now().timeIntervalSince(heartRateAt) > Self.heartRateLastsS { heartRate = nil }
        refresh()
        tellPhone()
        if now().timeIntervalSince(lastWrite) >= Self.writeEveryS { writeInBackground() }
    }

    // So that a tick falls on every second of the countdown
    var untilNextTick: Double {
        guard phase == .running, let state, state.phase == .running else { return 1 }
        guard let left = state.leftS ?? state.leftMetres.map({ $0 * 3.6 / state.kph }) else { return 1 }
        let part = left.truncatingRemainder(dividingBy: 1)
        return part < 0.05 ? part + 1 : part
    }

    private func startTicking() {
        guard ticksByItself else { return }
        ticking?.cancel()
        ticking = Task { [weak self] in
            while !Task.isCancelled, let wait = self?.untilNextTick {
                try? await Task.sleep(for: .seconds(wait + 0.01))
                guard !Task.isCancelled else { return }
                self?.tick()
            }
        }
    }

    private func refresh() {
        guard let run, let old = state else { return }
        let new = run.log.state(at: now())
        state = new
        if let signal = StepSignal(from: old, to: new) { onSignal?(signal) }
    }

    private func runChanged() {
        save()
        refresh()
        tellPhone()
        keepSessionInStep()
        rememberWalkSpeed()
        writeInBackground()
    }

    private func take(_ change: WorkoutChange) {
        switch change {
        case .heartRate(let rate):
            heartRate = rate
            heartRateAt = now()
        case .paused(let time): sessionPaused(true, at: time)
        case .resumed(let time): sessionPaused(false, at: time)
        case .ended(let time):
            guard phase == .running else { return }
            ending = Task { await finishByItself(at: time) }
        }
    }

    // The session answers our own pauses too, and those are known already
    private func sessionPaused(_ isPaused: Bool, at time: Date) {
        guard phase == .running else { return }
        asked.removeAll { now().timeIntervalSince($0.at) > Self.echoWithinS }
        if let answered = asked.firstIndex(where: { $0.isPaused == isPaused }) {
            asked.removeSubrange(...answered)
            // It may have missed what was asked while it was still busy
            if isPaused != isSessionPaused { askSession() }
            return
        }
        guard isPaused != isSessionPaused else { return }
        isSessionPaused = isPaused
        if run?.log.add(isPaused ? .pause : .resume, at: time) == true { runChanged() } else { keepSessionInStep() }
    }

    private func keepSessionInStep() {
        let isPaused = state?.phase == .paused
        guard isPaused != isSessionPaused else { return }
        isSessionPaused = isPaused
        askSession()
    }

    private func askSession() {
        asked.append((isSessionPaused, now()))
        if isSessionPaused { store.pause() } else { store.resume() }
    }

    // MARK: The speed for walking

    private func walkKph(_ unit: DistanceUnit) -> Double {
        let last = defaults.double(forKey: Self.walkKey)
        return last > 0 ? last : 5 // the log puts it on the grid of the unit: 3.1 mph
    }

    private func rememberWalkSpeed() {
        guard let state, let plan, state.planDoneAt == nil, plan.steps[state.stepIndex].kph == nil else { return }
        defaults.set(state.kph, forKey: Self.walkKey)
    }

    // MARK: Writing

    private func writeInBackground() {
        let time = now()
        lastWrite = time
        run?.aliveUntil = time
        save()
        Task {
            do { try await write(until: time) } catch {
                // The next write starts from the same place
                Self.logger.error("distance not written: \(error, privacy: .public)")
            }
        }
    }

    // One at a time, so that nothing is written twice
    private func write(until time: Date) async throws {
        let before = writing
        let task = Task {
            _ = await before?.result
            guard let run else { return }
            let from = run.writtenUntil
            let until = run.log.countedUntil(time)
            guard until > from else { return }
            let pieces = run.log.pieces(from: from, to: until)
            if !pieces.isEmpty { try await store.add(pieces, of: run.log.id) }
            self.run?.writtenUntil = until
            save()
        }
        writing = task
        try await task.value
    }

    // For tests: all that was asked for is done
    func written() async {
        await Task.yield()
        _ = await writing?.result
    }

    func finished() async { await ending?.value }

    private func save() {
        guard let run else { return }
        do { try file.write(run) } catch { Self.logger.error("run not stored: \(error, privacy: .public)") }
    }

    private func readFile() -> StoredRun? {
        do { return try file.read() } catch {
            Self.logger.error("stored run not readable: \(error, privacy: .public)")
            do { try file.setAside() } catch { Self.logger.error("stored run not set aside: \(error, privacy: .public)") }
            return nil
        }
    }

    private func deleteFile() {
        do { try file.delete() } catch { Self.logger.error("stored run not deleted: \(error, privacy: .public)") }
    }

    // MARK: The end

    func finish() async throws {
        try await finish(at: now())
    }

    private func finish(at time: Date) async throws {
        guard phase == .running || (phase == .saving && didFailToSave), let run else { return }
        // Tried again, it still ends when Finish was pressed first
        let end = run.endedAt ?? run.log.countedUntil(max(run.log.start, time))
        ticking?.cancel()
        state = run.log.state(at: end)
        try await self.end(run, at: end, afterFailure: .saving) {
            if run.endedAt != nil {
                try await saveAgain(run.log, until: end)
            } else {
                try await write(until: end)
                try await store.save(run.log, until: end)
            }
        }
    }

    private func end(
        _ run: StoredRun, at end: Date, afterFailure: Phase, saveToHealth: @MainActor () async throws -> Void
    ) async throws {
        self.run?.endedAt = end
        save()
        phase = .saving
        didFailToSave = false
        // Before it is saved, as the session takes the phone along when it ends. The rest is for the watch
        await tellPhoneTheEnd(.saved)
        do {
            try await saveToHealth()
        } catch {
            Self.logger.error("run not saved: \(error, privacy: .public)")
            didFailToSave = true
            phase = afterFailure
            throw error
        }
        saved(run.log)
    }

    // An earlier try may have saved it, or the session itself may be broken
    private func saveAgain(_ log: RunRecordLog, until end: Date) async throws {
        if try await store.hasSaved(log.id) { return store.dropSession() }
        do {
            try await write(until: end)
            try await store.save(log, until: end)
        } catch {
            Self.logger.error("run not saved with its session: \(error, privacy: .public)")
            store.dropSession()
            if try await !store.hasSaved(log.id) { try await store.saveWithoutSession(log, until: end) }
        }
    }

    // didFailToSave says when it didn't work
    private func finishByItself(at time: Date) async {
        try? await finish(at: time)
    }

    func saveRescued() async throws {
        guard phase == .rescue, let run else { return }
        let end = rescueEnd(run)
        try await self.end(run, at: end, afterFailure: .rescue) {
            if try await !store.hasSaved(run.log.id) { try await store.saveWithoutSession(run.log, until: end) }
        }
        await expectLeftover(from: run.log.start)
    }

    // The system may save the lost session as a workout of its own, also after this. The runner has answered for
    // that run, so it would be there twice, or although it was discarded
    private func expectLeftover(from start: Date) async {
        defaults.set(leftovers + [start.timeIntervalSince1970], forKey: Self.leftoversKey)
        await deleteLeftovers()
    }

    private var leftovers: [Double] { defaults.array(forKey: Self.leftoversKey) as? [Double] ?? [] }

    private func deleteLeftovers() async {
        var left: [Double] = []
        for start in leftovers where now().timeIntervalSince1970 - start < Self.leftoverDays * 86_400 {
            do {
                if try await !store.deleteLeftover(from: Date(timeIntervalSince1970: start)) { left.append(start) }
            } catch {
                Self.logger.error("leftover not deleted: \(error, privacy: .public)")
                left.append(start)
            }
        }
        defaults.set(left, forKey: Self.leftoversKey)
    }

    // Discarded runs whose distance Health kept
    private var undeleted: [String] {
        get { defaults.stringArray(forKey: Self.undeletedKey) ?? [] }
        set { defaults.set(newValue, forKey: Self.undeletedKey) }
    }

    private func deleteUndeleted() async {
        for id in undeleted {
            do {
                // Offered again after a crash, it may have been saved
                if let run = UUID(uuidString: id), try await !store.hasSaved(run) { try await store.deleteDistance(of: run) }
                undeleted.removeAll { $0 == id }
            } catch {
                Self.logger.error("distance still not deleted: \(error, privacy: .public)")
            }
        }
    }

    private func saved(_ log: RunRecordLog) {
        deleteFile()
        run = nil
        savedRun = log.id
        phase = .askEffort
        onSaved?(log.plan)
    }

    func discard() async {
        guard phase == .running || phase == .rescue || (phase == .saving && didFailToSave), let run else { return }
        let isRescue = phase == .rescue
        ticking?.cancel()
        phase = .discarding
        didFailToSave = false
        _ = await writing?.result
        // Never the distance of a workout that is in Health already
        if run.endedAt != nil, await isSaved(run.log.id) {
            store.dropSession()
            return saved(run.log)
        }
        await tellPhoneTheEnd(.discarded)
        do { try await store.discard(run.log.id) } catch {
            Self.logger.error("distance not deleted: \(error, privacy: .public)")
            undeleted.append(run.log.id.uuidString)
        }
        deleteFile()
        if isRescue { await expectLeftover(from: run.log.start) }
        self.run = nil
        state = nil
        phase = .idle
    }

    // The runner can leave it out
    func rate(_ effort: Int?) async {
        guard phase == .askEffort else { return }
        phase = .idle
        state = nil
        guard let effort, let savedRun else { return }
        // Without it, the phone asks
        do { try await store.rate(effort, of: savedRun) } catch { Self.logger.error("effort not saved: \(error, privacy: .public)") }
    }
}
