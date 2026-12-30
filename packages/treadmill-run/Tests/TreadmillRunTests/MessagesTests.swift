import XCTest
@testable import TreadmillRun

final class CommandTests: XCTestCase {
    private var sent = SentMessages()

    // Pressed on a message the watch sent at that moment
    private func command(_ kind: Command.Kind, step: Int, of run: RunRecordLog, sentAt seconds: Double) -> Command {
        Command(
            id: UUID(), runId: run.id, number: sent.next(at: at(seconds), since: run.start), stepIndex: step, kind: kind)
    }

    func testChangesTheSpeedByATenthOfTheUnit() {
        var seen: [UUID] = []
        var km = log(easy)
        XCTAssertTrue(km.carryOut(command(.slower, step: 0, of: km, sentAt: 10), at: at(10), sent: sent, seen: &seen))
        XCTAssertEqual(km.state(at: at(10)).kph, 9.9)
        XCTAssertTrue(km.carryOut(command(.faster, step: 0, of: km, sentAt: 11), at: at(11), sent: sent, seen: &seen))
        XCTAssertTrue(km.carryOut(command(.faster, step: 0, of: km, sentAt: 12), at: at(12), sent: sent, seen: &seen))
        XCTAssertEqual(km.state(at: at(12)).kph, 10.1)

        var miles = log(plan([step(.run, .open, kph: 6 * 1.609344)], unit: .mi))
        XCTAssertTrue(miles.carryOut(command(.faster, step: 0, of: miles, sentAt: 10), at: at(10), sent: sent, seen: &seen))
        XCTAssertEqual(miles.state(at: at(10)).kph, 6.1 * 1.609344, accuracy: 1e-9)
    }

    func testGoesBackToThePlannedSpeed() {
        var seen: [UUID] = []
        var run = log(easy)
        run.add(.speed(kph: 9.2), at: at(10))
        let back = command(.backToPlanned, step: 0, of: run, sentAt: 11)
        XCTAssertTrue(run.carryOut(back, at: at(11), sent: sent, seen: &seen))
        XCTAssertEqual(run.state(at: at(11)).kph, 10)
        XCTAssertEqual(seen, [back.id])
    }

    func testPausesAndGoesOn() {
        var seen: [UUID] = []
        var run = log(easy)
        XCTAssertTrue(run.carryOut(command(.pause, step: 0, of: run, sentAt: 10), at: at(10), sent: sent, seen: &seen))
        XCTAssertEqual(run.state(at: at(20)).phase, .paused)
        XCTAssertTrue(run.carryOut(command(.resume, step: 0, of: run, sentAt: 20), at: at(20), sent: sent, seen: &seen))
        XCTAssertEqual(run.state(at: at(20)).phase, .running)
    }

    func testCarriesOutTheSameCommandOnce() {
        var seen: [UUID] = []
        var run = log(easy)
        let slower = command(.slower, step: 0, of: run, sentAt: 10)
        XCTAssertTrue(run.carryOut(slower, at: at(10), sent: sent, seen: &seen))
        XCTAssertFalse(run.carryOut(slower, at: at(11), sent: sent, seen: &seen))
        XCTAssertEqual(run.state(at: at(11)).kph, 9.9)
        XCTAssertEqual(seen, [slower.id])
    }

    func testAnswersACommandForAnotherStepWithoutCarryingItOut() {
        for kind in [Command.Kind.nextStep, .faster, .slower, .backToPlanned] {
            var seen: [UUID] = []
            var (run, now) = intervalsAtStep(3)
            run.add(.speed(kph: 11.8), at: at(now))
            let before = run
            now += 1
            let late = command(kind, step: 2, of: run, sentAt: now)
            XCTAssertFalse(run.carryOut(late, at: at(now), sent: sent, seen: &seen))
            XCTAssertEqual(run, before)
            XCTAssertEqual(seen, [late.id])
        }
    }

    func testPausesAlsoWhenTheStepJustChanged() {
        var seen: [UUID] = []
        var (run, now) = intervalsAtStep(3)
        XCTAssertTrue(run.carryOut(command(.pause, step: 2, of: run, sentAt: now), at: at(now), sent: sent, seen: &seen))
        now += 1
        XCTAssertEqual(run.state(at: at(now)).phase, .paused)
    }

    func testIgnoresAnotherRun() {
        var seen: [UUID] = []
        var run = log(easy)
        let other = Command(
            id: UUID(), runId: UUID(), number: sent.next(at: at(10), since: t0), stepIndex: 0, kind: .pause)
        XCTAssertFalse(run.carryOut(other, at: at(10), sent: sent, seen: &seen))
        XCTAssertEqual(run.entries, [])
        XCTAssertEqual(seen, [])
    }

    func testRefusesAPressOnAMessageOlderThanThreeSeconds() {
        for kind in [Command.Kind.faster, .slower, .pause, .nextStep] {
            var seen: [UUID] = []
            var (run, now) = intervalsAtStep(3)
            now += 1
            let before = run
            let press = command(kind, step: 3, of: run, sentAt: now)
            XCTAssertFalse(run.carryOut(press, at: at(now + 3.001), sent: sent, seen: &seen))
            XCTAssertEqual(run, before)
            XCTAssertEqual(seen, [press.id]) // answered, so that the phone stops waiting
            XCTAssertFalse(run.carryOut(press, at: at(now + 3.001), sent: sent, seen: &seen))
            let inTime = command(kind, step: 3, of: run, sentAt: now)
            XCTAssertTrue(run.carryOut(inTime, at: at(now + 3), sent: sent, seen: &seen))
        }
    }

    func testRefusesALateResume() {
        var seen: [UUID] = []
        var run = log(easy)
        run.add(.pause, at: at(10))
        let resume = command(.resume, step: 0, of: run, sentAt: 11)
        XCTAssertFalse(run.carryOut(resume, at: at(15), sent: sent, seen: &seen))
        XCTAssertEqual(run.state(at: at(15)).phase, .paused)
        XCTAssertEqual(seen, [resume.id])
    }

    func testRefusesAPressOnAMessageItDoesNotKnow() {
        var seen: [UUID] = []
        var run = log(easy)
        let press = command(.pause, step: 0, of: run, sentAt: 10)
        // The app was started again in between
        XCTAssertFalse(run.carryOut(press, at: at(11), sent: SentMessages(), seen: &seen))
        XCTAssertEqual(seen, [press.id])
    }
}

final class SentMessagesTests: XCTestCase {
    func testNumbersRiseAlsoWithinAMillisecondAndWithAClockSetBack() {
        var sent = SentMessages()
        let numbers = [1, 1, 1.0001, 0.5, 2].map { sent.next(at: at($0), since: t0) }
        XCTAssertEqual(numbers, numbers.sorted())
        XCTAssertEqual(Set(numbers).count, numbers.count)
    }

    func testNumbersGoOnRisingAfterTheAppWasStartedAgain() {
        var before = SentMessages()
        var last = 0
        for i in 0..<500 { last = before.next(at: at(Double(i) * 0.2), since: t0) }
        var after = SentMessages()
        XCTAssertGreaterThan(after.next(at: at(101), since: t0), last)
    }

    func testAMessageFromAClockThatWasSetBackIsNotNew() {
        var sent = SentMessages()
        let number = sent.next(at: at(3600), since: t0)
        XCTAssertFalse(sent.isRecent(number, at: at(10)))
    }
}

final class LiveMessageTests: XCTestCase {
    func testAnswersTheLastTenCommands() {
        let ids = (0..<12).map { _ in UUID() }
        let message = LiveMessage(log(easy), number: 1, at: at(1), heartRate: nil, seen: ids, ended: nil)
        XCTAssertEqual(message.answered, Array(ids.suffix(10)))
    }

    // The system takes 100 KB in 10 seconds
    func testStaysSmallEnoughToBeSentEverySecond() throws {
        let long = plan((0..<60).map { n in
            step(n % 2 == 0 ? .run : .walk, .distance(metres: 1609.344), kph: 19.312128, rep: .init(n: n / 2 + 1, of: 30))
        })
        let seen = (0..<10).map { _ in UUID() }
        let message = LiveMessage(log(long), number: 7_200_000, at: at(7200), heartRate: 166, seen: seen, ended: nil)
        XCTAssertLessThan(try RunJSON.encode(message).count, 9_000)
    }

    func testReadsFieldsItDoesNotKnow() throws {
        let command = Command(id: UUID(), runId: UUID(), number: 7, stepIndex: 2, kind: .pause)
        let read = try RunJSON.decode(Command.self, from: edited(command) { $0["later"] = ["a": 1] })
        XCTAssertEqual(read, command)
        let message = LiveMessage(log(intervals), number: 7, at: at(12.5), heartRate: 141, seen: [], ended: .saved)
        XCTAssertEqual(try RunJSON.decode(LiveMessage.self, from: edited(message) { $0["later"] = 1 }), message)
    }

    // The system keeps it until the next run ends
    func testTheEndHoldsOnlyTheRunAndHowItEnded() throws {
        let message = LiveMessage(log(intervals), number: 7, at: at(12.5), heartRate: 141, seen: [], ended: .saved)
        let end = try XCTUnwrap(RunEnd(message))
        let object = try JSONSerialization.jsonObject(with: RunJSON.encode(end)) as? [String: Any]
        XCTAssertEqual(object.map { Set($0.keys) }, ["version", "runId", "ended"])
        XCTAssertEqual(try RunJSON.decode(RunEnd.self, from: RunJSON.encode(end)), end)
        // 1.4.0 left the whole message
        XCTAssertEqual(try RunJSON.decode(RunEnd.self, from: RunJSON.encode(message)), end)
        XCTAssertEqual(try RunEnd.shortened(RunJSON.encode(message)), try RunJSON.encode(end))
        XCTAssertNil(try RunEnd.shortened(RunJSON.encode(end)))
        XCTAssertNil(RunEnd(LiveMessage(log(intervals), number: 7, at: at(12.5), heartRate: nil, seen: [], ended: nil)))
    }

    func testRefusesAHigherVersionAndAnUnknownKind() throws {
        let command = Command(id: UUID(), runId: UUID(), number: 7, stepIndex: 2, kind: .pause)
        XCTAssertThrowsError(try RunJSON.decode(Command.self, from: edited(command) { $0["version"] = 2 })) {
            XCTAssertEqual($0 as? RunJSON.UnknownVersion, .init(version: 2))
        }
        XCTAssertThrowsError(try RunJSON.decode(Command.self, from: edited(command) { $0["kind"] = "sprint" }))
        XCTAssertThrowsError(try RunJSON.decode(Command.self, from: edited(command) { $0["number"] = nil }))
        XCTAssertThrowsError(try RunJSON.decode(Command.self, from: Data("no".utf8)))
        let link = try RunLink(log(easy), at: at(10)).text()
        XCTAssertThrowsError(try RunLink(text: link.replacingOccurrences(of: "\"version\":1", with: "\"version\":2")))
    }

    func testRefusesAPlanItCannotRun() throws {
        let decoder = JSONDecoder()
        XCTAssertEqual(try decoder.decode(RunPlan.self, from: JSONEncoder().encode(intervals)), intervals)
        XCTAssertThrowsError(try decoder.decode(RunPlan.self, from: edited(easy) { $0["steps"] = [Any]() }))
        let endless = Data(#"{"type": "time", "seconds": 1e300}"#.utf8)
        XCTAssertThrowsError(try decoder.decode(RunPlan.Goal.self, from: endless))
        XCTAssertThrowsError(try decoder.decode(RunPlan.self, from: edited(easy) {
            $0["steps"] = [["step": "run", "goal": ["type": "distance", "metres": 0], "effort": 2]]
        }))
    }

    private func edited(_ value: some Encodable, _ edit: (inout [String: Any]) -> Void) throws -> Data {
        var object = try JSONSerialization.jsonObject(with: RunJSON.encode(value)) as! [String: Any]
        edit(&object)
        return try JSONSerialization.data(withJSONObject: object)
    }
}

final class RunLinkTests: XCTestCase {
    func testCarriesTheStepsReallyRun() throws {
        var (run, now) = intervalsAtStep(3)
        now += 20
        run.add(.pause, at: at(now))
        let link = try RunLink(text: RunLink(run, at: at(now + 60)).text())
        XCTAssertEqual(link.version, 1)
        XCTAssertEqual(link.plannedId, intervals.plannedId)
        XCTAssertEqual(link.unit, .km)
        XCTAssertFalse(link.isComplete)
        XCTAssertNil(link.extra)
        XCTAssertEqual(link.steps.map(\.durationS), [10, 10, 10, 20])
        XCTAssertEqual(link.steps[3].distanceM, 67.222) // to the millimetre
    }

    func testKeepsTheExtraRunningApart() {
        var run = log(easy)
        run.add(.keepRunning, at: at(3000))
        let link = RunLink(run, at: at(3060))
        XCTAssertTrue(link.isComplete)
        XCTAssertEqual(link.steps, [FinishedStep(durationS: 2700, distanceM: 7500)])
        XCTAssertEqual(link.extra, FinishedStep(durationS: 360, distanceM: 1000))
    }

    private func link(
        plannedId: String = "a", steps: [String] = [#"{"durationS":5,"distanceM":10}"#], extra: String = "null"
    ) throws -> RunLink {
        let list = steps.joined(separator: ",")
        return try RunLink(text: """
            {"version":1,"plannedId":"\(plannedId)","unit":"km","isComplete":true,"steps":[\(list)],"extra":\(extra)}
            """)
    }

    func testRefusesImpossibleSteps() throws {
        XCTAssertNoThrow(try link(steps: [#"{"durationS":86400,"distanceM":1000000}"#]))
        for step in [
            #"{"durationS":-5,"distanceM":10}"#, #"{"durationS":5,"distanceM":-10}"#,
            #"{"durationS":86401,"distanceM":10}"#, #"{"durationS":5,"distanceM":1000001}"#,
            #"{"durationS":5,"distanceM":1e999}"#,
        ] {
            XCTAssertThrowsError(try link(steps: [step]), step)
            XCTAssertThrowsError(try link(extra: step), "extra \(step)")
        }
    }

    func testRefusesMoreStepsThanARunCanHave() throws {
        let step = #"{"durationS":5,"distanceM":10}"#
        XCTAssertEqual(try link(steps: Array(repeating: step, count: 200)).steps.count, 200)
        XCTAssertThrowsError(try link(steps: Array(repeating: step, count: 201)))
    }

    func testRefusesAnEmptyOrEndlessPlannedId() throws {
        XCTAssertNoThrow(try link(plannedId: String(repeating: "a", count: 100)))
        XCTAssertThrowsError(try link(plannedId: ""))
        XCTAssertThrowsError(try link(plannedId: String(repeating: "a", count: 101)))
    }

    func testStaysSmall() throws {
        let long = plan((0..<40).map { step($0 % 2 == 0 ? .run : .walk, .time(seconds: 1234.5678), kph: 11.3) })
        var run = log(long)
        for i in 1...40 { run.add(.nextStep, at: at(Double(i) * 1111.123456)) }
        run.add(.keepRunning, at: at(50_000))
        let link = RunLink(run, at: at(60_000.98765))
        XCTAssertEqual(link.steps.count, 40)
        XCTAssertLessThan(try link.text().utf8.count, 4096)
    }
}
