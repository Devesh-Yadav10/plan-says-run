import TreadmillRun
import WatchConnectivity
import WatchRuns
import XCTest
@testable import PlansaysCapacitorWatch

private final class FakeSession: WatchSession {
    var delegate: WCSessionDelegate?
    var activationState: WCSessionActivationState = .notActivated
    var isPaired = false
    var isWatchAppInstalled = false
    var refuses = false
    private(set) var contexts: [[String: Any]] = []
    var receivedApplicationContext: [String: Any] = [:]
    var activations = 0
    let answers: Bool

    init(paired: Bool, answers: Bool = true) {
        isPaired = paired
        self.answers = answers
    }

    func updateApplicationContext(_ context: [String: Any]) throws {
        if refuses { throw WCError(.payloadTooLarge) }
        contexts.append(context)
    }

    func activate() {
        activations += 1
        guard answers else { return }
        activationState = .activated
        delegate?.session(.default, activationDidCompleteWith: .activated, error: nil)
    }
}

// Like the real session, it is active only some time after activate() has returned
private final class SlowSession: WatchSession {
    var delegate: WCSessionDelegate?
    private(set) var activationState: WCSessionActivationState = .notActivated
    let isPaired = true
    let isWatchAppInstalled = false
    let receivedApplicationContext: [String: Any] = [:]
    func updateApplicationContext(_ context: [String: Any]) throws {}
    private let lock = NSLock()
    private var calls = 0
    var activations: Int { lock.withLock { calls } }

    func activate() {
        lock.withLock { calls += 1 }
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.3) { [self] in
            activationState = .activated
            delegate?.session(.default, activationDidCompleteWith: .activated, error: nil)
        }
    }
}

final class WatchLinkTests: XCTestCase {
    func testSaysWhetherAWatchIsPairedOnceTheSessionIsActive() async {
        for paired in [true, false] {
            let answer = await WatchLink(session: FakeSession(paired: paired)).watch()?.isPaired
            XCTAssertEqual(answer, paired)
        }
    }

    func testReadsThePairingAgainWithoutActivatingAgain() async {
        let session = FakeSession(paired: false)
        let link = WatchLink(session: session)
        _ = await link.watch()?.isPaired
        session.isPaired = true
        let answer = await link.watch()?.isPaired
        XCTAssertEqual(answer, true)
        XCTAssertEqual(session.activations, 1)
    }

    func testActivatesOnceForRequestsAtTheSameTime() async {
        let session = SlowSession()
        let link = WatchLink(session: session)
        let answers = await withTaskGroup(of: Bool?.self) { group in
            for _ in 0..<8 { group.addTask { await link.watch()?.isPaired } }
            return await group.reduce(into: []) { $0.append($1) }
        }
        XCTAssertEqual(answers, Array(repeating: true, count: 8))
        XCTAssertEqual(session.activations, 1)
    }

    func testGivesNoAnswerWhenTheSessionDoesNotActivateInTime() async {
        let answer = await WatchLink(session: FakeSession(paired: true, answers: false), limit: 0.05).watch()?.isPaired
        XCTAssertNil(answer)
    }

    func testHasNoWatchOnADeviceThatCannotPairOne() async {
        let answer = await WatchLink(session: nil).watch()?.isPaired
        XCTAssertEqual(answer, false)
    }

    func testOurAppIsOnlyOnAPairedWatch() async {
        let session = FakeSession(paired: true)
        let link = WatchLink(session: session)
        for (paired, installed, hasApp) in [(true, false, false), (true, true, true), (false, true, false)] {
            session.isPaired = paired
            session.isWatchAppInstalled = installed
            let watch = await link.watch()
            XCTAssertEqual(watch, WatchLink.Watch(isPaired: paired, hasApp: hasApp))
        }
    }

    func testSendsTheListToOurApp() async {
        let session = FakeSession(paired: true)
        let link = WatchLink(session: session)
        let withoutApp = await link.send(Data("a".utf8))
        XCTAssertEqual(withoutApp, .noApp)
        session.isWatchAppInstalled = true
        let sent = await link.send(Data("b".utf8))
        XCTAssertEqual(sent, .sent)
        XCTAssertEqual(session.contexts.map { $0["runs"] as? Data }, [Data("b".utf8)])
        session.refuses = true
        let refused = await link.send(Data("c".utf8))
        XCTAssertEqual(refused, .failed)
    }

    func testFailsToSendWhenTheSessionDoesNotActivate() async {
        let sent = await WatchLink(session: FakeSession(paired: true, answers: false), limit: 0.05).send(Data())
        XCTAssertEqual(sent, .failed)
    }

    func testTellsOnlyWhenTheWatchOrTheAppChanged() async {
        let session = FakeSession(paired: true)
        let link = WatchLink(session: session)
        var changes = 0
        link.onChange = { changes += 1 }
        _ = await link.watch()
        link.sessionWatchStateDidChange(.default) // a complication, for example
        XCTAssertEqual(changes, 0)
        session.isWatchAppInstalled = true
        _ = await link.send(Data()) // must not hide the change
        link.sessionWatchStateDidChange(.default)
        link.sessionWatchStateDidChange(.default)
        XCTAssertEqual(changes, 1)
    }

    func testHandsOverTheEndOfARunAlsoOneFromBefore() async {
        let session = FakeSession(paired: true)
        session.receivedApplicationContext = [RunEnd.contextKey: Data("a".utf8)]
        let link = WatchLink(session: session)
        var ends: [Data] = []
        link.onLastOfRun = { ends.append($0) }
        await link.start()
        XCTAssertEqual(session.activations, 1)
        link.session(.default, didReceiveApplicationContext: [RunEnd.contextKey: Data("b".utf8)])
        link.session(.default, didReceiveApplicationContext: ["other": 1])
        link.session(.default, didReceiveApplicationContext: [:]) // the runner deleted all data
        XCTAssertEqual(ends, [Data("a".utf8), Data("b".utf8)])
    }
}
