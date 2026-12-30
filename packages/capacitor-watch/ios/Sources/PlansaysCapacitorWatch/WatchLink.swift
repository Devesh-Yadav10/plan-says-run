import Foundation
import TreadmillRun
import WatchConnectivity
import WatchRuns

// The part of WCSession that tells about the watch and sends to our app on it
protocol WatchSession: AnyObject {
    var delegate: WCSessionDelegate? { get set }
    var activationState: WCSessionActivationState { get }
    var isPaired: Bool { get }
    var isWatchAppInstalled: Bool { get }
    var receivedApplicationContext: [String: Any] { get }
    func activate()
    func updateApplicationContext(_ context: [String: Any]) throws
}

extension WCSession: WatchSession {}

// The paired Apple Watch and our app on it. WCSession knows only once it is activated, so the first
// answer waits for that.
final class WatchLink: NSObject, WCSessionDelegate {
    struct Watch: Equatable {
        let isPaired: Bool
        let hasApp: Bool
    }
    enum Sent { case sent, noApp, failed }

    static let shared = WatchLink()

    // The watch or the app on it is another one than the last time it was known
    var onChange: (() -> Void)?
    // The end of a treadmill run, which also comes when the phone was out of reach. The newest comes again
    // at every launch
    var onLastOfRun: ((Data) -> Void)?
    #if targetEnvironment(simulator)
    // All messages of a run, as simulators can't mirror a workout session
    var onMessage: ((Data) -> Void)?
    #endif
    private let session: WatchSession?
    private let limit: TimeInterval
    private let lock = NSLock()
    private var waiting: [UUID: CheckedContinuation<Void, Never>] = [:]
    private var last: Watch?

    init(session: WatchSession? = WCSession.isSupported() ? WCSession.default : nil, limit: TimeInterval = 5) {
        self.session = session
        self.limit = limit
        super.init()
        session?.delegate = self
    }

    // Without this it only listens once it was asked for the watch
    func start() async { _ = await current() }

    // nil when the session did not activate in time
    func watch() async -> Watch? {
        let watch = await current()
        // Not for a send: a change it notices must still be told
        if let watch { lock.withLock { last = watch } }
        return watch
    }

    private func current() async -> Watch? {
        guard let session else { return Watch(isPaired: false, hasApp: false) }
        if session.activationState != .activated { await activate(session) }
        return session.activationState == .activated ? Self.watch(session) : nil
    }

    private static func watch(_ session: WatchSession) -> Watch {
        Watch(isPaired: session.isPaired, hasApp: session.isPaired && session.isWatchAppInstalled)
    }

    // The newest list takes the place of one that the watch has not received yet
    func send(_ list: Data) async -> Sent {
        guard let watch = await current() else { return .failed }
        guard let session, watch.hasApp else { return .noApp }
        do {
            try session.updateApplicationContext([WatchRunList.contextKey: list])
            return .sent
        } catch {
            NSLog("Plan Says Run: the runs were not sent to the watch app: %@", error.localizedDescription)
            return .failed
        }
    }

    // Only the first of the requests that wait activates: WCSession crashes when two threads do at once
    private func activate(_ session: WatchSession) async {
        let id = UUID()
        await withCheckedContinuation { continuation in
            lock.lock()
            let isFirst = waiting.isEmpty
            waiting[id] = continuation
            lock.unlock()
            DispatchQueue.global().asyncAfter(deadline: .now() + limit) { [weak self] in self?.resume(id) }
            if isFirst { session.activate() }
        }
    }

    private func resume(_ id: UUID) {
        lock.withLock { waiting.removeValue(forKey: id) }?.resume()
    }

    private func resumeAll() {
        for id in lock.withLock({ Array(waiting.keys) }) { resume(id) }
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        if let error { NSLog("Plan Says Run: the watch session did not activate: %@", error.localizedDescription) }
        resumeAll()
        if state == .activated, let session = self.session { takeLastOfRun(session.receivedApplicationContext) }
    }

    func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) { takeLastOfRun(context) }

    #if targetEnvironment(simulator)
    func session(_ session: WCSession, didReceiveMessageData data: Data) { onMessage?(data) }
    #endif

    private func takeLastOfRun(_ context: [String: Any]) {
        if let data = context[RunEnd.contextKey] as? Data { onLastOfRun?(data) }
    }

    func sessionWatchStateDidChange(_ session: WCSession) {
        guard let session = self.session, session.activationState == .activated else { return }
        let watch = Self.watch(session)
        let isNew = lock.withLock {
            defer { last = watch }
            return last != watch
        }
        if isNew { onChange?() }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    // Another watch took over: the next status activates again
    func sessionDidDeactivate(_ session: WCSession) {}
}
