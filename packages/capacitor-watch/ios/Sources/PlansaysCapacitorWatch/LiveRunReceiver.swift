import Capacitor
import Foundation
import HealthKit
import TreadmillRun
import UIKit
import UserNotifications
import WatchConnectivity

// The way back to the watch
protocol LiveSession: AnyObject {
    func send(_ data: Data) async throws
}

extension HKWorkoutSession: LiveSession {
    func send(_ data: Data) async throws { try await sendToRemoteWorkoutSession(data: data) }
}

protocol LiveNotices {
    func show(_ words: LiveRunWords)
    func remove()
}

// Of the notification that a run started, as the app handed them over
struct LiveRunWords: Codable, Equatable {
    let title: String
    let body: String

    // Until the app has run once. The texts are those of packages/text
    static let english = LiveRunWords(
        title: "Your treadmill run has started", body: "Tap to see your speed and what is left.")
}

// The treadmill run on the watch, as the watch sends it. iOS starts the app in the background for it
@MainActor
public final class LiveRunReceiver: NSObject {
    struct Lost: Error {}

    private struct Last {
        let message: LiveMessage
        let json: JSObject // as it came, with what this version doesn't know
        let receivedAt: Date
    }

    public static let shared = LiveRunReceiver()

    private static let lostAfterS = 3.0
    private static let wordsKey = "plansays.liveRun.words"
    private static let announcedKey = "plansays.liveRun.announced"
    // Has to live as long as the handler
    private static let healthStore = HKHealthStore()

    var onMessage: ((JSObject) -> Void)?
    var session: (any LiveSession)?
    private var last: Last?
    private var over: UUID? // the run of the last end that came alone
    private let defaults: UserDefaults
    private let notices: any LiveNotices
    private let isInFront: @MainActor () -> Bool
    private let now: () -> Date

    init(
        defaults: UserDefaults = .standard, notices: any LiveNotices = PhoneNotices(),
        isInFront: @escaping @MainActor () -> Bool = { UIApplication.shared.applicationState != .background },
        now: @escaping () -> Date = { .now }
    ) {
        self.defaults = defaults
        self.notices = notices
        self.isInFront = isInFront
        self.now = now
    }

    // Call on every launch from didFinishLaunching: iOS hands over the run right after it
    public func start() {
        if HKHealthStore.isHealthDataAvailable() {
            Self.healthStore.workoutSessionMirroringStartHandler = { session in
                session.delegate = self
                DispatchQueue.main.async { self.session = session }
            }
        }
        let link = WatchLink.shared
        link.onLastOfRun = { data in DispatchQueue.main.async { self.takeEnd(data) } }
        #if targetEnvironment(simulator)
        session = SimulatorSession()
        link.onMessage = { data in DispatchQueue.main.async { self.take([data]) } }
        #endif
        Task { await link.start() }
    }

    // MARK: From the watch

    // Several come at once after iOS had stopped the app for a while. The newest of a run is enough
    func take(_ data: [Data]) {
        var taken: [Last] = []
        for next in data.compactMap(read) where isNews(next.message) {
            last = next
            if taken.last?.message.runId == next.message.runId { taken.removeLast() }
            taken.append(next)
        }
        for next in taken {
            announce(next.message)
            onMessage?(next.json)
        }
    }

    // The end alone, as the watch leaves it for a phone that is out of reach
    func takeEnd(_ data: Data) {
        let end: RunEnd
        do { end = try RunJSON.decode(RunEnd.self, from: data) } catch {
            NSLog("LiveRun: the end of a run was not read: \(error)")
            return
        }
        // The system hands over an older one again, which says nothing about the run that goes on
        guard last == nil || last?.message.runId == end.runId else { return }
        last = nil
        over = end.runId
        removeNotice(of: end.runId)
        onMessage?(["version": end.version, "runId": end.runId.uuidString, "ended": end.ended.rawValue])
    }

    private func read(_ data: Data) -> Last? {
        do {
            let message = try RunJSON.decode(LiveMessage.self, from: data)
            guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let json = JSTypes.coerceDictionaryToJSObject(object)
            else { throw CocoaError(.propertyListReadCorrupt) }
            return Last(message: message, json: json, receivedAt: now())
        } catch {
            NSLog("LiveRun: a message of the watch was not read: \(error)")
            return nil
        }
    }

    private func isNews(_ message: LiveMessage) -> Bool {
        guard message.runId != over else { return false }
        guard let last = last?.message else { return true }
        guard message.runId == last.runId else { return last.ended != nil || message.sentAt >= last.sentAt }
        return last.ended == nil && message.number > last.number
    }

    func current() -> (message: JSObject, ageMs: Int)? {
        last.map { ($0.json, Int((now().timeIntervalSince($0.receivedAt) * 1000).rounded())) }
    }

    // MARK: To the watch

    // number: of the message the runner saw. The id comes back in `answered`
    func send(_ kind: Command.Kind, stepIndex: Int, number: Int) async throws -> UUID {
        guard let last, last.message.ended == nil, now().timeIntervalSince(last.receivedAt) < Self.lostAfterS
        else { throw Lost() }
        guard let session else {
            NSLog("LiveRun: \(kind.rawValue) was not sent: the watch has not opened a new session yet")
            throw Lost()
        }
        let command = Command(
            id: UUID(), runId: last.message.runId, number: number, stepIndex: stepIndex, kind: kind)
        do { try await session.send(RunJSON.encode(command)) } catch {
            NSLog("LiveRun: \(kind.rawValue) was not sent: \(error)")
            throw Lost()
        }
        return command.id
    }

    // MARK: The notification

    // Once per run, also when iOS closes the app in between. A run that opened in the app needs none
    private func announce(_ message: LiveMessage) {
        if message.ended != nil { return removeNotice(of: message.runId) }
        guard !isAnnounced(message.runId) else { return }
        defaults.set(message.runId.uuidString, forKey: Self.announcedKey)
        if !isInFront() { notices.show(words) }
    }

    private func isAnnounced(_ run: UUID) -> Bool { defaults.string(forKey: Self.announcedKey) == run.uuidString }

    private func removeNotice(of run: UUID) { if isAnnounced(run) { notices.remove() } }

    func pageShown() { notices.remove() }

    func setWords(_ words: LiveRunWords) throws {
        defaults.set(try JSONEncoder().encode(words), forKey: Self.wordsKey)
    }

    private var words: LiveRunWords {
        guard let data = defaults.data(forKey: Self.wordsKey) else { return .english }
        do { return try JSONDecoder().decode(LiveRunWords.self, from: data) } catch {
            NSLog("LiveRun: the stored words were not read: \(error)")
            return .english
        }
    }
}

extension LiveRunReceiver: HKWorkoutSessionDelegate {
    nonisolated public func workoutSession(
        _ session: HKWorkoutSession, didReceiveDataFromRemoteWorkoutSession data: [Data]
    ) {
        DispatchQueue.main.async { self.take(data) }
    }

    nonisolated public func workoutSession(
        _ session: HKWorkoutSession, didDisconnectFromRemoteDeviceWithError error: (any Error)?
    ) {
        if let error { NSLog("LiveRun: the watch was lost: \(error)") }
        // The watch opens a new one
        DispatchQueue.main.async { if self.session === session { self.session = nil } }
    }

    nonisolated public func workoutSession(
        _ session: HKWorkoutSession, didChangeTo to: HKWorkoutSessionState, from: HKWorkoutSessionState, date: Date
    ) {}

    nonisolated public func workoutSession(_ session: HKWorkoutSession, didFailWithError error: any Error) {
        NSLog("LiveRun: the session of the watch failed: \(error)")
    }
}

#if targetEnvironment(simulator)
final class SimulatorSession: LiveSession {
    func send(_ data: Data) async throws {
        guard WCSession.default.isReachable else { throw LiveRunReceiver.Lost() }
        WCSession.default.sendMessageData(data, replyHandler: nil)
    }
}
#endif

struct PhoneNotices: LiveNotices {
    static let id = "live-run"

    // What a notification that comes while the app is in front may do
    static func inFront(_ notification: String) -> UNNotificationPresentationOptions {
        notification == id ? [] : [.banner, .sound]
    }

    func show(_ words: LiveRunWords) {
        let notice = RunImportPlugin.notification(id: Self.id, title: words.title, body: words.body, route: "#/live")
        UNUserNotificationCenter.current().add(notice) { error in
            if let error { NSLog("LiveRun: the notification was not shown: \(error)") }
        }
    }

    func remove() {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [Self.id])
        center.removeDeliveredNotifications(withIdentifiers: [Self.id])
    }
}
