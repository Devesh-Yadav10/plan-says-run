import WatchRuns
import WorkoutKit
import XCTest
@testable import PlansaysCapacitorWatch

private func workout(_ session: String) -> [String: Any] {
    [
        "sessionId": session, "date": "2026-12-15", "name": "Easy run", "location": "outdoor",
        "blocks": [["repeat": 1, "steps": [["goal": ["type": "open"], "purpose": "work", "name": "Run"]]]],
    ]
}

private func watchRun(_ session: String) -> [String: Any] {
    [
        "sessionId": session, "choice": "outdoor", "outdoor": workout(session),
        "run": [
            "plannedId": session, "sessionId": session, "date": "2026-12-15", "nameId": "easy", "name": "Easy run",
            "unit": "km", "steps": [["step": "run", "goal": ["type": "open"], "kph": 10, "effort": 2]],
        ],
    ]
}

final class WatchSendingTests: XCTestCase {
    func testARunInBothAppsHasOnePlanId() throws {
        let sending = try WatchSending(
            workouts: [workout("b")], watchRuns: [watchRun("a"), watchRun("b")], language: "de", at: .now)
        XCTAssertEqual(sending.offered.map(\.sessionId), ["a", "b"])
        XCTAssertEqual(sending.plans.map(\.plan.id), [sending.offered[1].planId])
        XCTAssertNotEqual(sending.offered[0].planId, sending.offered[1].planId)
        let list = try WatchRunList(try XCTUnwrap(sending.list))
        XCTAssertEqual(list.runs.map(\.planId), sending.offered.map(\.planId))
        XCTAssertEqual(list.language, "de")
    }

    func testTellsOurAppWhichRunsReachedApple() throws {
        let sending = try WatchSending(
            workouts: [workout("a"), workout("b")], watchRuns: [watchRun("a"), watchRun("b"), watchRun("treadmill")],
            language: "de", at: .now)
        let there = { (missing: Set<UUID>) in
            try WatchRunList(try XCTUnwrap(sending.list(missing: missing))).runs.map(\.isInWorkoutApp)
        }
        XCTAssertEqual(try there([]), [true, true, false])
        XCTAssertEqual(try there([sending.offered[0].planId]), [false, true, false])
        XCTAssertEqual(try there(Set(sending.plans.map(\.plan.id))), [false, false, false]) // without the permission
    }

    func testWithoutOurAppOnlyTheWorkoutsAreThere() throws {
        let sending = try WatchSending(workouts: [workout("a"), workout("b")], watchRuns: [], language: "en", at: .now)
        XCTAssertEqual(Set(sending.plans.map(\.plan.id)).count, 2)
        XCTAssertTrue(sending.offered.isEmpty)
        XCTAssertTrue(try WatchRunList(try XCTUnwrap(sending.list)).runs.isEmpty)
    }

    func testHasNoListForOurAppWhenThePhoneDoesNotKnowIt() throws {
        let sending = try WatchSending(workouts: [workout("a")], watchRuns: nil, language: "en", at: .now)
        XCTAssertNil(sending.list)
        XCTAssertEqual(sending.plans.count, 1)
    }

    func testIsRefusedWithoutThePermissionOnlyWhenAppleWorkoutHasAPart() throws {
        let toEmpty = try WatchSending(workouts: [], watchRuns: [], language: nil, at: .now)
        XCTAssertFalse(toEmpty.isRefused(in: .authorized))
        XCTAssertFalse(toEmpty.isRefused(in: .notDetermined)) // nothing can be there
        XCTAssertTrue(toEmpty.isRefused(in: .denied)) // some can be left from before
        XCTAssertTrue(toEmpty.isRefused(in: .restricted))
        let workouts = try WatchSending(workouts: [workout("a")], watchRuns: [], language: nil, at: .now)
        XCTAssertTrue(workouts.isRefused(in: .notDetermined))
        let forOurApp = try WatchSending(workouts: [workout("a")], watchRuns: [watchRun("a")], language: nil, at: .now)
        XCTAssertFalse(forOurApp.isRefused(in: .denied))
    }

    func testRefusesARequestThatIsNotLists() {
        XCTAssertThrowsError(try WatchSending(workouts: nil, watchRuns: [], language: nil, at: .now))
        XCTAssertThrowsError(try WatchSending(workouts: [], watchRuns: ["a"], language: nil, at: .now))
    }
}
