import TreadmillRun
import XCTest
@testable import WatchApp

private struct OutOfReach: Error {}

private final class FakeChannel: PhoneChannel {
    var onPress: ((Data) -> Void)?
    var isInReach = true
    var hangs = false
    var hasSession: () -> Bool = { true }
    private(set) var opened = 0
    private(set) var tries = 0
    private(set) var arrived: [LiveMessage] = []

    // As the real one: it says that it worked also without a phone
    func open() async throws { opened += 1 }

    func send(_ data: Data) async throws {
        tries += 1
        while hangs { try await Task.sleep(for: .milliseconds(5)) }
        if !isInReach || !hasSession() { throw OutOfReach() }
        arrived.append(try RunJSON.decode(LiveMessage.self, from: data))
    }
}

@MainActor
final class PhoneLinkTests: XCTestCase {
    private let channel = FakeChannel()
    private let health = FakeWorkouts()
    private let file = RunFile(url: URL.temporaryDirectory.appending(path: "\(UUID()).json"))
    private var time = t0
    private var left: [LiveMessage] = []
    private var link: PhoneLink? // the recorder does not keep it

    override func tearDown() async throws { try? file.delete() }

    // The recorder with its phone, as the app puts them together
    private func started(_ plan: RunPlan) async throws -> Recorder {
        let recorder = Recorder(
            store: health, file: file, defaults: UserDefaults(suiteName: "PhoneLinkTests")!, now: { self.time },
            ticksByItself: false)
        link = PhoneLink(
            recorder: recorder, channel: channel,
            leave: { self.left.append(try! RunJSON.decode(LiveMessage.self, from: $0)) },
            now: { self.time }, repeatEveryS: 0.01, endWaitS: 0.05)
        try await recorder.start(plan)
        await settle()
        return recorder
    }

    private func settle() async { for _ in 0..<20 { await Task.yield() } }

    private func run(_ recorder: Recorder, until seconds: Double) async {
        while time < at(seconds) {
            time = time.addingTimeInterval(1)
            recorder.tick()
            await settle()
        }
    }

    private func press(_ kind: Command.Kind) throws -> Data {
        let seen = try XCTUnwrap(channel.arrived.last)
        return try RunJSON.encode(Command(
            id: UUID(), runId: seen.runId, number: seen.number, stepIndex: seen.state.stepIndex, kind: kind))
    }

    func testSendsTheRunEverySecond() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 60)
        XCTAssertEqual(channel.opened, 1)
        XCTAssertEqual(channel.arrived.map(\.sentAt), (0...60).map { at(Double($0)) })
    }

    func testCarriesOutWhatThePhoneSendsAndAnswersAtOnce() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 10)
        channel.onPress?(try press(.slower))
        await settle()
        XCTAssertEqual(recorder.state?.kph, 9.9)
        XCTAssertEqual(channel.arrived.last?.answered.count, 1)
        XCTAssertEqual(channel.arrived.last?.sentAt, at(10))
    }

    func testIgnoresAPressItCannotRead() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 10)
        channel.onPress?(Data("no".utf8))
        XCTAssertEqual(recorder.state?.kph, 10)
    }

    func testGoesOnSendingWithoutThePhoneAndOpensAgainEveryThirtySeconds() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 100)
        channel.isInReach = false
        await run(recorder, until: 165)
        XCTAssertEqual(channel.tries, 166)
        XCTAssertEqual(channel.opened, 4) // at 0, 102, 132 and 162 s
        channel.isInReach = true
        await run(recorder, until: 250)
        XCTAssertEqual(channel.opened, 4)
        XCTAssertEqual(channel.arrived.last?.sentAt, at(250))
    }

    func testOpensAgainWhenSendingNeverComesBack() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 40)
        channel.hangs = true
        await run(recorder, until: 75)
        XCTAssertEqual(channel.opened, 2)
        channel.hangs = false
    }

    func testAPhoneOutOfReachChangesNothingInTheRecording() async throws {
        channel.isInReach = false
        let recorder = try await started(easy)
        await run(recorder, until: 400)
        await recorder.written()
        try await recorder.finish()
        XCTAssertEqual(health.metres, 1000, accuracy: 0.1)
        XCTAssertEqual(health.saved.map(\.end), [at(360)])
    }

    func testOpensForEveryRun() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 5)
        await recorder.discard()
        try await recorder.start(runWalk)
        await settle()
        XCTAssertEqual(channel.opened, 2)
    }

    func testSaysAFewTimesThatTheRunIsOverAndLeavesItForLater() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 20)
        try await recorder.finish()
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(channel.arrived.compactMap(\.ended), [.saved, .saved, .saved])
        XCTAssertEqual(left.map(\.ended), [.saved])
    }

    // Nothing can be sent once the session is over
    func testTheEndArrivesBeforeTheSessionGoes() async throws {
        channel.hasSession = { [health] in health.hasSession }
        let recorder = try await started(easy)
        await run(recorder, until: 20)
        await recorder.discard()
        XCTAssertEqual(channel.arrived.last?.ended, .discarded)
        let discarded = channel.arrived.last?.runId
        try await recorder.start(easy)
        await run(recorder, until: 40)
        try await recorder.finish()
        // The end of the run before is still repeated
        XCTAssertEqual(channel.arrived.last { $0.runId != discarded }?.ended, .saved)
    }

    func testAPhoneThatNeverAnswersDoesNotKeepARunFromEnding() async throws {
        let recorder = try await started(easy)
        await run(recorder, until: 20)
        channel.hangs = true
        await recorder.discard()
        XCTAssertEqual(recorder.phase, .idle)
        XCTAssertEqual(left.map(\.ended), [.discarded])
        try await recorder.start(easy)
        await run(recorder, until: 40)
        try await recorder.finish()
        XCTAssertEqual(health.saved.count, 1)
        XCTAssertEqual(left.map(\.ended), [.discarded, .saved])
        channel.hangs = false
    }

    // The system keeps it until the next run ends
    func testLeavesNoHeartRateBehind() async throws {
        let recorder = try await started(easy)
        health.onChange?(.heartRate(150))
        await run(recorder, until: 1)
        XCTAssertEqual(channel.arrived.last?.heartRate, 150)
        await recorder.discard()
        XCTAssertEqual(left.count, 1)
        XCTAssertNil(left.last?.heartRate)
    }

    // 100 KB in 10 seconds is all the system takes, and then it takes nothing
    func testManyChangesLeaveRoomForTheMessagesAfterThem() async throws {
        let long = plan((0..<60).map { step($0 % 2 == 0 ? .run : .walk, .distance(metres: 1609.344), kph: 19.312128) })
        let recorder = try await started(long)
        for second in 1...20 {
            for part in 1...5 {
                time = at(Double(second) - 1 + Double(part) * 0.15)
                recorder.add(.speed(kph: 4 + Double(second) + Double(part) / 10))
                await settle()
            }
            time = at(Double(second))
            recorder.tick()
            await settle()
        }
        for start in 0...10 {
            let window = channel.arrived.filter { (at(Double(start))..<at(Double(start) + 10)).contains($0.sentAt) }
            XCTAssertLessThan(try window.reduce(0) { $0 + (try RunJSON.encode($1).count) }, 100_000)
        }
        // Each carries the whole run. After 3 seconds without one the phone says that it lost the watch
        let times = channel.arrived.map(\.sentAt)
        for (time, next) in zip(times, times.dropFirst()) { XCTAssertLessThan(next.timeIntervalSince(time), 2) }
        XCTAssertGreaterThan(times.count, 11)
    }
}
