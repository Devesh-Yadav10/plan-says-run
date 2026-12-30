import Foundation
import TreadmillRun
import XCTest
@testable import WatchRuns

private let time = Date(timeIntervalSince1970: 1_797_000_000)

private func watchRun(_ session: String = "2026-12-15-run-0", steps: Any? = nil) -> [String: Any] {
    [
        "sessionId": session,
        "choice": "treadmill",
        "run": [
            "plannedId": "planned-\(session)", "sessionId": session, "date": "2026-12-15", "nameId": "easy",
            "name": "Easy run", "unit": "km",
            "steps": steps ?? [["step": "run", "goal": ["type": "distance", "metres": 7500], "kph": 10, "isLimit": true, "effort": 2]],
        ],
        "outdoor": [
            "sessionId": session, "date": "2026-12-15", "name": "Easy run", "location": "outdoor",
            "blocks": [
                ["repeat": 1, "steps": [["goal": ["type": "distance", "metres": 7500], "purpose": "work", "name": "Run"]]]
            ],
        ],
    ]
}

final class WatchRunListTests: XCTestCase {
    func testTheWatchReadsWhatThePhoneSends() throws {
        let (a, b) = (UUID(), UUID())
        let data = try WatchRunList.data([watchRun("a"), watchRun("b")], ids: ["b": b, "a": a], language: "hu", at: time)
        let list = try WatchRunList(data)
        XCTAssertEqual(list.sentAt, time)
        XCTAssertEqual(list.language, "hu")
        XCTAssertEqual(list.runs.map(\.planId), [a, b])
        XCTAssertEqual(list.runs.map(\.id), ["planned-a", "planned-b"])
        let first = try XCTUnwrap(list.runs.first)
        XCTAssertEqual(first.choice, .treadmill)
        XCTAssertEqual(first.treadmill.steps.first?.kph, 10)
        XCTAssertEqual(try makeCustomWorkout(first.outdoor).displayName, "Easy run")
    }

    func testSaysWhichRunsAppleHasToo() throws {
        let (a, b) = (UUID(), UUID())
        let data = try WatchRunList.data(
            [watchRun("a"), watchRun("b")], ids: ["a": a, "b": b], inWorkoutApp: [b], language: nil, at: time)
        XCTAssertEqual(try WatchRunList(data).runs.map(\.isInWorkoutApp), [false, true])
    }

    // From a phone that has not been updated yet
    func testReadsARunThatDoesNotSayWhetherAppleHasIt() throws {
        let data = try WatchRunList.data([watchRun("a")], ids: ["a": UUID()], language: nil, at: time)
        var list = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        var runs = try XCTUnwrap(list["runs"] as? [[String: Any]])
        runs[0]["isInWorkoutApp"] = nil
        list["runs"] = runs
        XCTAssertNil(try WatchRunList(JSONSerialization.data(withJSONObject: list)).runs[0].isInWorkoutApp)
    }

    func testAnEmptyListIsAListToo() throws {
        let list = try WatchRunList(WatchRunList.data([], ids: [:], language: nil, at: time))
        XCTAssertTrue(list.runs.isEmpty)
        XCTAssertNil(list.language)
    }

    func testRefusesWhatTheWatchCouldNotUse() {
        var noOutdoorSteps = watchRun()
        noOutdoorSteps["outdoor"] = ["sessionId": "x", "date": "2026-12-15", "name": "Empty", "location": "outdoor", "blocks": [Any]()]
        for bad in [watchRun(steps: [Any]()), noOutdoorSteps, ["sessionId": "2026-12-15-run-0"]] {
            XCTAssertThrowsError(
                try WatchRunList.data([bad], ids: ["2026-12-15-run-0": UUID()], language: nil, at: time)
            ) { error in
                guard case WatchMappingError.invalid = error else { return XCTFail("expected .invalid, got \(error)") }
            }
        }
    }

    func testRefusesStepsThatWouldStopTheWatch() {
        let step: [String: Any] = ["step": "run", "goal": ["type": "distance", "metres": 800], "kph": 12, "effort": 4]
        let wrong: [[String: Any]] = [
            ["kph": 0], ["kph": -3], ["kph": 1e300], ["effort": 0], ["effort": 6], ["rep": ["n": 1, "of": 0]],
            ["rep": ["n": 3, "of": 2]], ["rep": ["n": 0, "of": 2]], ["rep": ["n": 1, "of": Int.max]],
        ]
        XCTAssertNoThrow(try send([watchRun(steps: [step])]))
        for part in wrong {
            XCTAssertThrowsError(try send([watchRun(steps: [step.merging(part) { $1 }])]), "\(part)")
        }
    }

    func testRefusesTheSameRunTwiceAndPartsOfDifferentRuns() {
        XCTAssertThrowsError(try send([watchRun("a"), watchRun("a")]))
        var mixed = watchRun("a")
        mixed["outdoor"] = watchRun("b")["outdoor"]
        XCTAssertThrowsError(try send([mixed]))
    }

    private func send(_ runs: [[String: Any]]) throws -> Data {
        let ids = Dictionary(runs.compactMap { $0["sessionId"] as? String }.map { ($0, UUID()) }) { first, _ in first }
        return try WatchRunList.data(runs, ids: ids, language: nil, at: time)
    }

    func testRefusesARunWithoutAnId() {
        XCTAssertThrowsError(try WatchRunList.data([watchRun()], ids: [:], language: nil, at: time))
    }

    func testRefusesAnotherVersionAndSaysWhich() {
        XCTAssertThrowsError(try WatchRunList(Data(#"{"version":2,"list":"new"}"#.utf8))) {
            XCTAssertEqual(($0 as? WatchRunList.UnknownVersion)?.version, 2)
        }
    }
}
