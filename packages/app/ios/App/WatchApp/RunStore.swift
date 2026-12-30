import Foundation
import Observation
import TreadmillRun
import WatchConnectivity
import WatchRuns
import os

// The coming runs as the phone sent them, and what the runner chose and did here
@MainActor @Observable
final class RunStore {
    typealias Run = WatchRunList.Run
    typealias Choice = WatchRunList.Choice

    enum Page {
        case openPhone // nothing was ever sent, or too long ago
        case updateApp // the phone sends what only a newer watch app can read
        case empty // turned off, no plan, or a plan without a run in the next days
        // next: today's run to start. alsoToday: those done, and a second one
        case runs(next: Run?, isDoneToday: Bool, alsoToday: [Run], later: [Run])
    }

    // A later change on the phone counts more than an earlier choice here
    private struct Chosen: Codable {
        let choice: Choice
        let phoneHad: Choice
    }

    private static let choicesKey = "choices"
    private static let doneKey = "doneRuns"
    private static let neededKey = "neededVersion"
    private static let keepS = 14 * 86_400.0
    private static let staleS = 7 * 86_400.0
    private static let logger = Logger(subsystem: "run.plansays.app.watchkitapp", category: "runs")

    @ObservationIgnored var onEmptied: (() -> Void)?
    private(set) var words: Words
    private var list: WatchRunList?
    // The version of the last list that was too new to read, or 0
    private var needed: Int { didSet { defaults.set(needed, forKey: Self.neededKey) } }
    private var choices: [String: Chosen]
    private var done: [String: Date] // by planned id, when it was recorded here
    @ObservationIgnored private let url: URL
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let runFile: RunFile

    init(
        url: URL = .documentsDirectory.appending(path: "runs.json"), defaults: UserDefaults = .standard,
        runFile: RunFile = .standard
    ) {
        self.url = url
        self.runFile = runFile
        self.defaults = defaults
        let sent = Self.read(url)
        list = sent
        choices = Self.stored(Self.choicesKey, in: defaults)
        done = Self.stored(Self.doneKey, in: defaults)
        needed = defaults.integer(forKey: Self.neededKey)
        words = Words(language: sent?.language)
    }

    private static func read(_ url: URL) -> WatchRunList? {
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        do { return try WatchRunList(Data(contentsOf: url)) } catch {
            logger.error("stored runs not readable: \(error, privacy: .public)")
            return nil
        }
    }

    private static func stored<Value: Decodable>(_ key: String, in defaults: UserDefaults) -> [String: Value] {
        guard let data = defaults.data(forKey: key) else { return [:] }
        do { return try JSONDecoder().decode([String: Value].self, from: data) } catch {
            logger.error("\(key, privacy: .public) not readable: \(error, privacy: .public)")
            return [:]
        }
    }

    private func keep(_ values: [String: some Encodable], _ key: String) {
        guard !values.isEmpty else { return defaults.removeObject(forKey: key) }
        do { defaults.set(try JSONEncoder().encode(values), forKey: key) } catch {
            Self.logger.error("\(key, privacy: .public) not stored: \(error, privacy: .public)")
        }
    }

    // MARK: From the phone

    func receive(_ data: Data, at time: Date = .now) {
        let new: WatchRunList
        do { new = try WatchRunList(data) } catch let error as WatchRunList.UnknownVersion where error.version > WatchRunList.version {
            Self.logger.error("runs of the phone in version \(error.version, privacy: .public)")
            needed = error.version
            return deleteList()
        } catch {
            // The older list is still of use
            Self.logger.error("runs of the phone not readable: \(error, privacy: .public)")
            return
        }
        needed = 0
        if new.language != list?.language { words = Words(language: new.language) }
        list = new
        do { try data.write(to: url, options: .atomic) } catch {
            Self.logger.error("runs not stored: \(error, privacy: .public)")
        }
        let phoneHas = Dictionary(new.runs.map { ($0.id, $0.choice) }) { first, _ in first }
        choices = choices.filter { phoneHas[$0.key] == $0.value.phoneHad }
        keep(choices, Self.choicesKey)
        // Also sent when the runner deletes all data. Else what was done stays: a run that the phone logged is no
        // longer in the list, but it was still done today
        if new.runs.isEmpty {
            done = [:]
            keep(done, Self.doneKey)
            do { try runFile.deleteUnreadable() } catch {
                Self.logger.error("copy of a run not deleted: \(error, privacy: .public)")
            }
            onEmptied?()
        }
        // The system hands over the last list at every launch, however old it is
        deleteOld(at: time)
    }

    // The phone may have deleted its data since, and could not say so
    func deleteOld(at time: Date = .now) {
        if let list, isOld(list, at: time) { deleteList() }
        let recent = done.filter { time.timeIntervalSince($0.value) < Self.keepS }
        guard recent.count < done.count else { return }
        done = recent
        keep(done, Self.doneKey)
    }

    private func isOld(_ list: WatchRunList, at time: Date) -> Bool { time.timeIntervalSince(list.sentAt) >= Self.staleS }

    private func deleteList() {
        list = nil
        choices = [:]
        keep(choices, Self.choicesKey)
        guard FileManager.default.fileExists(atPath: url.path) else { return }
        do { try FileManager.default.removeItem(at: url) } catch {
            Self.logger.error("runs not deleted: \(error, privacy: .public)")
        }
    }

    // MARK: The start page

    func page(at time: Date) -> Page {
        guard needed <= WatchRunList.version else { return .updateApp }
        guard let list, !isOld(list, at: time) else { return .openPhone }
        guard !list.runs.isEmpty else { return .empty }
        let today = Self.day(time)
        let ofToday = list.runs.filter { $0.treadmill.date == today }
        let next = ofToday.first { !isDone($0) }
        return .runs(
            next: next, isDoneToday: done.values.contains { Self.day($0) == today },
            alsoToday: ofToday.filter { $0.id != next?.id }, later: list.runs.filter { $0.treadmill.date > today })
    }

    // As the phone writes it, in the time zone of the runner
    private static func day(_ time: Date) -> String {
        let day = Calendar(identifier: .gregorian).dateComponents([.year, .month, .day], from: time)
        return String(format: "%04d-%02d-%02d", day.year ?? 0, day.month ?? 0, day.day ?? 0)
    }

    func choice(for run: Run) -> Choice {
        choices[run.id]?.choice ?? run.choice
    }

    func choose(_ choice: Choice, for run: Run) {
        choices[run.id] = Chosen(choice: choice, phoneHad: run.choice)
        keep(choices, Self.choicesKey)
    }

    func run(_ id: String) -> Run? { list?.runs.first { $0.id == id } }

    func isDone(_ run: Run) -> Bool { done[run.id] != nil }

    // Known here at once. The phone finds the run in Health later
    func markDone(_ plannedId: String, at time: Date = .now) {
        done[plannedId] = time
        keep(done, Self.doneKey)
    }
}

// Listens for the newest list, which the system also keeps for the next launch
final class RunReceiver: NSObject, WCSessionDelegate {
    private static let logger = Logger(subsystem: "run.plansays.app.watchkitapp", category: "receiver")
    private let store: RunStore
    @MainActor private var waiting: Data?

    @MainActor init(store: RunStore) {
        self.store = store
        super.init()
        store.onEmptied = { [weak self] in self?.takeBack() }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        if let error { Self.logger.error("not listening to the phone: \(error, privacy: .public)") }
        guard state == .activated else { return }
        take(session.receivedApplicationContext)
        DispatchQueue.main.async {
            self.shorten()
            if let data = self.waiting { self.leave(data) }
        }
    }

    func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) { take(context) }

    // The end of a run, which reaches a phone that was out of reach. Only the newest is kept
    @MainActor func leave(_ data: Data) {
        guard WCSession.default.activationState == .activated else { return waiting = data }
        waiting = nil
        do { try WCSession.default.updateApplicationContext([RunEnd.contextKey: data]) } catch {
            Self.logger.error("end of the run not left for the phone: \(error, privacy: .public)")
        }
    }

    // Also without an empty list: a new plan can take its place before the watch is in reach
    @MainActor private func shorten() {
        guard let left = WCSession.default.applicationContext[RunEnd.contextKey] as? Data else { return }
        do { if let short = try RunEnd.shortened(left) { leave(short) } } catch {
            Self.logger.error("end of the run not shortened: \(error, privacy: .public)")
        }
    }

    // An empty one takes its place, on the phone too
    @MainActor private func takeBack() {
        guard !WCSession.default.applicationContext.isEmpty else { return }
        do { try WCSession.default.updateApplicationContext([:]) } catch {
            Self.logger.error("end of the run not taken back: \(error, privacy: .public)")
        }
    }

    #if targetEnvironment(simulator)
    @MainActor let channel = SimulatorChannel()

    func session(_ session: WCSession, didReceiveMessageData data: Data) {
        DispatchQueue.main.async { self.channel.onPress?(data) }
    }
    #endif

    private func take(_ context: [String: Any]) {
        guard let data = context[WatchRunList.contextKey] as? Data else { return }
        // Not a Task: these have to stay in order
        DispatchQueue.main.async { self.store.receive(data) }
    }
}
