import Capacitor
import TreadmillRun
import XCTest
@testable import PlansaysCapacitorWatch

private struct Refused: Error {}

private final class FakeSession: LiveSession {
    var refuses = false
    private(set) var sent: [Command] = []

    func send(_ data: Data) async throws {
        if refuses { throw Refused() }
        sent.append(try RunJSON.decode(Command.self, from: data))
    }
}

private final class FakeNotices: LiveNotices {
    private(set) var shown: [LiveRunWords] = []
    private(set) var isThere = false

    func show(_ words: LiveRunWords) {
        shown.append(words)
        isThere = true
    }

    func remove() { isThere = false }
}

@MainActor
final class LiveRunReceiverTests: XCTestCase {
    private var suite: String!
    private var defaults: UserDefaults!
    private let session = FakeSession()
    private let notices = FakeNotices()
    private var isInFront = true
    private var time = Date(timeIntervalSince1970: 1_797_000_000)
    private var told: [JSObject] = []

    override func setUp() async throws {
        suite = "LiveRunReceiverTests-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() async throws { defaults.removePersistentDomain(forName: suite) }

    // A new one on the same defaults is the app after iOS had closed it
    private func receiver() -> LiveRunReceiver {
        let receiver = LiveRunReceiver(
            defaults: defaults, notices: notices, isInFront: { self.isInFront }, now: { self.time })
        receiver.onMessage = { self.told.append($0) }
        receiver.session = session
        return receiver
    }

    private let first = RunRecordLog(id: UUID(), plan: .easy, start: Date(timeIntervalSince1970: 1_797_000_000), walkKph: 5)
    private let second = RunRecordLog(id: UUID(), plan: .easy, start: Date(timeIntervalSince1970: 1_797_003_600), walkKph: 5)

    private func message(
        _ log: RunRecordLog, _ number: Int, ended: LiveMessage.Ended? = nil, seen: [UUID] = []
    ) throws -> Data {
        try RunJSON.encode(LiveMessage(
            log, number: number, at: log.start.addingTimeInterval(Double(number)), heartRate: nil, seen: seen, ended: ended))
    }

    private var numbers: [Int] { told.compactMap { $0["number"] as? Int } }

    func testTellsTheAppWhatTheWatchSent() throws {
        let press = UUID()
        let receiver = receiver()
        XCTAssertNil(receiver.current())
        receiver.take([try message(first, 7, seen: [press])])
        let message = try XCTUnwrap(told.first)
        XCTAssertEqual(message["runId"] as? String, first.id.uuidString)
        XCTAssertEqual(message["answered"] as? [String], [press.uuidString])
        XCTAssertEqual((message["state"] as? JSObject)?["kph"] as? Double, 10)
        time += 5
        XCTAssertEqual(receiver.current()?.message["number"] as? Int, 7)
        XCTAssertEqual(receiver.current()?.ageMs, 5000)
    }

    func testDropsAMessageOlderThanTheLast() throws {
        let receiver = receiver()
        for number in [5, 7, 6, 7, 8] { receiver.take([try message(first, number)]) }
        XCTAssertEqual(numbers, [5, 7, 8])
    }

    // After the phone was locked for a while they all come at once
    func testTellsOnlyTheNewestOfABatch() throws {
        let receiver = receiver()
        receiver.take([try message(first, 5), try message(first, 6), Data("no".utf8), try message(first, 7)])
        XCTAssertEqual(numbers, [7])
        receiver.take([Data("no".utf8)])
        XCTAssertEqual(numbers, [7])
    }

    func testTellsAboutTheEndAlsoWithALaterRunInTheSameBatch() throws {
        let receiver = receiver()
        receiver.take([try message(first, 5)])
        receiver.take([try message(first, 6, ended: .saved), try message(second, 1)])
        XCTAssertEqual(told.compactMap { $0["ended"] as? String }, ["saved"])
        XCTAssertEqual(told.last?["runId"] as? String, second.id.uuidString)
    }

    func testANewRunTakesThePlaceOfTheOldOne() throws {
        let receiver = receiver()
        receiver.take([try message(first, 500)])
        receiver.take([try message(second, 1)])
        receiver.take([try message(first, 501)])
        receiver.take([try message(first, 502, ended: .saved)])
        XCTAssertEqual(numbers, [500, 1])
        XCTAssertEqual(receiver.current()?.message["runId"] as? String, second.id.uuidString)
    }

    func testKeepsTheEndOfARunAndTakesNothingAfterIt() throws {
        let receiver = receiver()
        receiver.take([try message(first, 5)])
        receiver.take([try message(first, 6, ended: .discarded)])
        receiver.take([try message(first, 7)])
        XCTAssertEqual(numbers, [5, 6])
        XCTAssertEqual(receiver.current()?.message["ended"] as? String, "discarded")
        receiver.take([try message(second, 1)])
        XCTAssertEqual(numbers, [5, 6, 1])
    }

    // MARK: The end that the watch left

    private func end(_ log: RunRecordLog, _ ended: LiveMessage.Ended = .saved) throws -> Data {
        let message = try RunJSON.decode(LiveMessage.self, from: message(log, 9, ended: ended))
        return try RunJSON.encode(XCTUnwrap(RunEnd(message)))
    }

    func testTheEndLeftByTheWatchEndsTheRunOnThePhone() async throws {
        isInFront = false
        let receiver = receiver()
        receiver.take([try message(first, 5)])
        receiver.takeEnd(try end(first, .discarded))
        XCTAssertFalse(notices.isThere)
        XCTAssertEqual(told.last?["runId"] as? String, first.id.uuidString)
        XCTAssertEqual(told.last?["ended"] as? String, "discarded")
        XCTAssertNil(receiver.current())
        await assertLost(receiver)
        // One that was still on its way
        receiver.take([try message(first, 6)])
        XCTAssertNil(receiver.current())
        XCTAssertEqual(told.count, 2)
    }

    func testTheEndOfAnotherRunDoesNotEndTheLiveOne() throws {
        isInFront = false
        let receiver = receiver()
        receiver.take([try message(second, 1)])
        receiver.takeEnd(try end(first))
        XCTAssertTrue(notices.isThere)
        XCTAssertEqual(told.count, 1)
        XCTAssertNotNil(receiver.current())
    }

    // iOS closed the app in between
    func testTheEndAtLaunchTakesOnlyTheNotificationOfItsRunAway() throws {
        isInFront = false
        receiver().take([try message(second, 1)])
        receiver().takeEnd(try end(first))
        XCTAssertTrue(notices.isThere)
        receiver().takeEnd(Data("no".utf8))
        XCTAssertTrue(notices.isThere)
        receiver().takeEnd(try end(second))
        XCTAssertFalse(notices.isThere)
    }

    func testTheNextRunIsTakenAfterTheEndLeftByTheWatch() throws {
        let receiver = receiver()
        receiver.takeEnd(try end(first))
        receiver.take([try message(second, 1)])
        XCTAssertEqual(receiver.current()?.message["number"] as? Int, 1)
    }

    // MARK: Presses

    func testSendsAPressForTheMessageTheRunnerSaw() async throws {
        let receiver = receiver()
        receiver.take([try message(first, 7)])
        time += 2.9
        let id = try await receiver.send(.backToPlanned, stepIndex: 0, number: 6)
        XCTAssertEqual(session.sent, [Command(id: id, runId: first.id, number: 6, stepIndex: 0, kind: .backToPlanned)])
    }

    func testIsLostAfterThreeSecondsOfSilence() async throws {
        let receiver = receiver()
        await assertLost(receiver) // no run at all
        receiver.take([try message(first, 7)])
        time += 3
        await assertLost(receiver)
        receiver.take([try message(first, 8)])
        session.refuses = true
        await assertLost(receiver)
        session.refuses = false
        receiver.session = nil
        await assertLost(receiver)
        receiver.session = session
        receiver.take([try message(first, 9, ended: .saved)])
        await assertLost(receiver)
        XCTAssertEqual(session.sent, [])
    }

    private func assertLost(_ receiver: LiveRunReceiver, line: UInt = #line) async {
        do {
            _ = try await receiver.send(.pause, stepIndex: 0, number: 7)
            XCTFail("should be lost", line: line)
        } catch { XCTAssertTrue(error is LiveRunReceiver.Lost, line: line) }
    }

    // MARK: The notification

    func testTellsOncePerRunWhenTheAppIsNotInFront() throws {
        isInFront = false
        let receiver = receiver()
        receiver.take([try message(first, 1)])
        receiver.take([try message(first, 2)])
        XCTAssertEqual(notices.shown, [.english])
        // iOS closed the app, and the watch opened it again
        let after = self.receiver()
        after.take([try message(first, 40)])
        XCTAssertEqual(notices.shown.count, 1)
        after.take([try message(second, 1)])
        XCTAssertEqual(notices.shown.count, 2)
    }

    func testDoesNotTellWhenTheRunOpenedInTheApp() throws {
        let receiver = receiver()
        receiver.take([try message(first, 1)])
        isInFront = false
        receiver.take([try message(first, 2)])
        XCTAssertEqual(notices.shown, [])
    }

    func testTheNotificationGoesWhenTheRunEndsOrItsPageIsOpen() throws {
        isInFront = false
        let receiver = receiver()
        receiver.take([try message(first, 1)])
        XCTAssertTrue(notices.isThere)
        receiver.take([try message(first, 2, ended: .saved)])
        XCTAssertFalse(notices.isThere)
        receiver.take([try message(second, 1)])
        XCTAssertTrue(notices.isThere)
        receiver.pageShown()
        XCTAssertFalse(notices.isThere)
    }

    // The system hands over the last end again at every launch
    func testTheEndOfAnOlderRunLeavesTheNotificationOfThisOne() throws {
        isInFront = false
        receiver().take([try message(second, 1)])
        let after = receiver()
        after.take([try message(first, 500, ended: .saved)])
        XCTAssertTrue(notices.isThere)
        after.take([try message(second, 2)])
        after.take([try message(first, 500, ended: .saved)])
        XCTAssertTrue(notices.isThere)
        after.take([try message(second, 3, ended: .saved)])
        XCTAssertFalse(notices.isThere)
    }

    func testARunThatIsOverIsNotAnnounced() throws {
        isInFront = false
        receiver().take([try message(first, 9, ended: .saved)])
        XCTAssertEqual(notices.shown, [])
    }

    // Its page opens by itself then
    func testDoesNotShowOverTheOpenApp() {
        XCTAssertEqual(PhoneNotices.inFront(PhoneNotices.id), [])
        XCTAssertEqual(PhoneNotices.inFront("another"), [.banner, .sound])
    }

    func testSaysItInTheWordsOfTheApp() throws {
        let words = LiveRunWords(title: "Elindult a futásod", body: "Koppints ide")
        try receiver().setWords(words)
        isInFront = false
        receiver().take([try message(first, 1)])
        XCTAssertEqual(notices.shown, [words])
    }
}

@MainActor
final class LiveRunPluginTests: XCTestCase {
    private func code(_ method: String, _ options: [String: Any]) throws -> String? {
        let plugin = LiveRunPlugin()
        XCTAssertTrue(plugin.pluginMethods.contains { $0.name == method })
        let answered = expectation(description: method)
        var code: String?
        let call = try XCTUnwrap(CAPPluginCall(
            callbackId: method, methodName: method, options: options,
            success: { _, _ in answered.fulfill() },
            error: { code = $0?.code; answered.fulfill() }))
        plugin.perform(Selector((method + ":")), with: call)
        wait(for: [answered], timeout: 5)
        return code
    }

    func testRefusesAPressItDoesNotKnow() throws {
        XCTAssertEqual(try code("send", ["kind": "sprint", "stepIndex": 0, "number": 1]), "invalidPress")
        XCTAssertEqual(try code("send", ["kind": "pause", "stepIndex": 0]), "invalidPress")
        XCTAssertEqual(try code("setWords", ["title": "a"]), "invalidWords")
        XCTAssertEqual(try code("setPage", [:]), "invalidPage")
    }

    func testSaysLostWithoutARun() throws {
        XCTAssertEqual(try code("send", ["kind": "pause", "stepIndex": 0, "number": 1]), "lost")
        XCTAssertNil(try code("current", [:]))
    }
}

extension RunPlan {
    fileprivate static let easy = RunPlan(
        plannedId: "a", sessionId: "a", date: "2026-12-15", nameId: "easy", name: "Easy run", unit: .km,
        steps: [Step(step: .run, goal: .distance(metres: 7500), goalUnit: nil, kph: 10, isLimit: true, effort: 2, rep: nil)])
}
