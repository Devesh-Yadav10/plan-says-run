import HealthKit
import XCTest
@testable import PlansaysCapacitorWatch
import TreadmillRun

private let app = "com.example.coach"
private let watchApp = "com.example.coach.watchkitapp"

final class WatchAppRunTests: XCTestCase {
    private func fixture() throws -> String {
        let file = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("treadmill-run/fixtures/link.json")
        return try String(contentsOf: file, encoding: .utf8)
    }

    private func read(_ text: Any?, from bundleId: String = watchApp) -> WatchAppRun {
        var metadata: [String: Any] = [HKMetadataKeyIndoorWorkout: true]
        metadata[LinkKey.metadata] = text
        return watchAppRun(from: bundleId, metadata: metadata, app: app)
    }

    func testReadsTheLinkTheWatchWrites() throws {
        guard case .linked(let link) = read(try fixture()) else { return XCTFail("no link") }
        XCTAssertEqual(link.plannedId, "2026-12-15-run-0")
        XCTAssertEqual(link.steps.count, 6)
        XCTAssertFalse(link.isComplete)
    }

    // Health on the phone names the iPhone app as the source of what its watch app saved (seen in paired simulators)
    func testAlsoKnowsARunSavedUnderTheNameOfTheIphoneApp() throws {
        guard case .linked = read(try fixture(), from: app) else { return XCTFail("no link") }
        XCTAssertEqual(read(nil, from: app), .lostSession)
    }

    func testARunWithoutALinkIsTheSystemsCopyOfALostSession() {
        XCTAssertEqual(read(nil), .lostSession)
        XCTAssertEqual(watchAppRun(from: watchApp, metadata: nil, app: app), .lostSession)
    }

    func testALinkThatCannotBeReadMakesItAPlainRun() throws {
        let later = try fixture().replacingOccurrences(of: #""version" : 1"#, with: #""version" : 2"#)
        XCTAssertNotEqual(later, try fixture())
        for text: Any in ["no JSON", "", "{}", later, 5] { XCTAssertEqual(read(text), .plain, "\(text)") }
    }

    func testIgnoresTheKeyInAWorkoutOfAnotherApp() throws {
        for other in ["com.apple.health.ABC", "com.example.coachwatchkitapp", "com.example.coach.other", "com.example"] {
            XCTAssertEqual(read(try fixture(), from: other), .plain, other)
            XCTAssertEqual(read(nil, from: other), .plain, other)
        }
    }

    func testForgetsTheSessionOfARunFromBeforeAReset() throws {
        let linked = read(try fixture())
        XCTAssertTrue(linked.isLinked)
        XCTAssertEqual(linked.read(afterReset: false), linked)
        XCTAssertEqual(linked.read(afterReset: true), .plain)
        XCTAssertEqual(WatchAppRun.lostSession.read(afterReset: true), .lostSession)
    }

    // The web app and the engine read these names
    func testTellsTheWebAppAboutTheStepsReallyRun() throws {
        guard case .linked(let link) = read(try fixture()) else { return XCTFail("no link") }
        let object = treadmillObject(link)
        XCTAssertEqual(object.keys.sorted(), ["isComplete", "plannedId", "steps", "unit"])
        XCTAssertEqual(object["plannedId"] as? String, "2026-12-15-run-0")
        XCTAssertEqual(object["unit"] as? String, "km")
        XCTAssertEqual(object["isComplete"] as? Bool, false)
        let steps = object["steps"] as? [[String: Double]]
        XCTAssertEqual(steps?.count, 6)
        XCTAssertEqual(steps?[1], ["durationS": 238.017, "distanceM": 800])
    }
}
