import XCTest
@testable import TreadmillRun

final class CommandTests: XCTestCase {
    private func command(_ kind: Command.Kind, step: Int, of run: RunRecordLog, id: UUID = UUID()) -> Command {
        Command(id: id, runId: run.id, stepIndex: step, kind: kind)
    }

    func testChangesTheSpeedByATenthOfTheUnit() {
        var seen: [UUID] = []
        var km = log(easy)
        XCTAssertTrue(km.carryOut(command(.slower, step: 0, of: km), at: at(10), seen: &seen))
        XCTAssertEqual(km.state(at: at(10)).kph, 9.9)
        XCTAssertTrue(km.carryOut(command(.faster, step: 0, of: km), at: at(11), seen: &seen))
        XCTAssertTrue(km.carryOut(command(.faster, step: 0, of: km), at: at(12), seen: &seen))
        XCTAssertEqual(km.state(at: at(12)).kph, 10.1)

        var miles = log(plan([step(.run, .open, kph: 6 * 1.609344)], unit: .mi))
        XCTAssertTrue(miles.carryOut(command(.faster, step: 0, of: miles), at: at(10), seen: &seen))
        XCTAssertEqual(miles.state(at: at(10)).kph, 6.1 * 1.609344, accuracy: 1e-9)
    }

    func testPausesAndGoesOn() {
        var seen: [UUID] = []
        var run = log(easy)
        XCTAssertTrue(run.carryOut(command(.pause, step: 0, of: run), at: at(10), seen: &seen))
        XCTAssertEqual(run.state(at: at(20)).phase, .paused)
        XCTAssertTrue(run.carryOut(command(.resume, step: 0, of: run), at: at(20), seen: &seen))
        XCTAssertEqual(run.state(at: at(20)).phase, .running)
    }

    func testCarriesOutTheSameCommandOnce() {
        var seen: [UUID] = []
        var run = log(easy)
        let slower = command(.slower, step: 0, of: run)
        XCTAssertTrue(run.carryOut(slower, at: at(10), seen: &seen))
        XCTAssertFalse(run.carryOut(slower, at: at(11), seen: &seen))
        XCTAssertEqual(run.state(at: at(11)).kph, 9.9)
        XCTAssertEqual(seen, [slower.id])
    }

    func testAnswersACommandForAnotherStepWithoutCarryingItOut() {
        for kind in [Command.Kind.nextStep, .faster, .slower] {
            var seen: [UUID] = []
            var (run, now) = intervalsAtStep(3)
            let before = run
            now += 1
            let late = command(kind, step: 2, of: run)
            XCTAssertFalse(run.carryOut(late, at: at(now), seen: &seen))
            XCTAssertEqual(run, before)
            XCTAssertEqual(seen, [late.id])
        }
    }

    func testPausesAlsoWhenTheStepJustChanged() {
        var seen: [UUID] = []
        var (run, now) = intervalsAtStep(3)
        XCTAssertTrue(run.carryOut(command(.pause, step: 2, of: run), at: at(now), seen: &seen))
        now += 1
        XCTAssertEqual(run.state(at: at(now)).phase, .paused)
    }

    func testIgnoresAnotherRun() {
        var seen: [UUID] = []
        var run = log(easy)
        let other = Command(id: UUID(), runId: UUID(), stepIndex: 0, kind: .pause)
        XCTAssertFalse(run.carryOut(other, at: at(10), seen: &seen))
        XCTAssertEqual(run.entries, [])
        XCTAssertEqual(seen, [])
    }
}

final class LiveMessageTests: XCTestCase {
    func testAnswersTheLastTenCommands() {
        let ids = (0..<12).map { _ in UUID() }
        let message = LiveMessage(log(easy), number: 1, at: at(1), heartRate: nil, seen: ids, ended: nil)
        XCTAssertEqual(message.answered, Array(ids.suffix(10)))
    }

    func testReadsFieldsItDoesNotKnow() throws {
        let command = Command(id: UUID(), runId: UUID(), stepIndex: 2, kind: .pause)
        let read = try RunJSON.decode(Command.self, from: edited(command) { $0["later"] = ["a": 1] })
        XCTAssertEqual(read, command)
        let message = LiveMessage(log(intervals), number: 7, at: at(12.5), heartRate: 141, seen: [], ended: .saved)
        XCTAssertEqual(try RunJSON.decode(LiveMessage.self, from: edited(message) { $0["later"] = 1 }), message)
    }

    func testRefusesAHigherVersionAndAnUnknownKind() throws {
        let command = Command(id: UUID(), runId: UUID(), stepIndex: 2, kind: .pause)
        XCTAssertThrowsError(try RunJSON.decode(Command.self, from: edited(command) { $0["version"] = 2 })) {
            XCTAssertEqual($0 as? RunJSON.UnknownVersion, .init(version: 2))
        }
        XCTAssertThrowsError(try RunJSON.decode(Command.self, from: edited(command) { $0["kind"] = "sprint" }))
        XCTAssertThrowsError(try RunJSON.decode(Command.self, from: Data("no".utf8)))
        let link = try RunLink(log(easy), at: at(10)).text()
        XCTAssertThrowsError(try RunLink(text: link.replacingOccurrences(of: "\"version\":1", with: "\"version\":2")))
    }

    func testRefusesAPlanItCannotRun() throws {
        let decoder = JSONDecoder()
        XCTAssertEqual(try decoder.decode(RunPlan.self, from: JSONEncoder().encode(intervals)), intervals)
        XCTAssertThrowsError(try decoder.decode(RunPlan.self, from: edited(easy) { $0["steps"] = [Any]() }))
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

    func testRefusesImpossibleSteps() {
        for step in [#"{"durationS":-5,"distanceM":10}"#, #"{"durationS":5,"distanceM":-10}"#] {
            let text = #"{"version":1,"plannedId":"a","unit":"km","isComplete":true,"steps":[\#(step)]}"#
            XCTAssertThrowsError(try RunLink(text: text))
        }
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
