import XCTest

final class ActivityTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    // A hike from Health is listed with the runs, with its distance and climb, and opens nothing
    func testHikeFromHealthIsListed() {
        let app = importScenarios(["hike", "outdoorRun"])
        let web = app.webViews
        XCTAssertTrue(web.staticTexts["Hike"].waitForExistence(timeout: 60), "The hike is not listed")
        XCTAssertTrue(web.staticTexts["12.00 km"].exists, "The hike's distance is not shown")
        // "." for the no-break space between a number and its unit, which a label may show as a plain one
        let climb = web.staticTexts.matching(NSPredicate(format: "label MATCHES %@", "640.m climb · .*")).firstMatch
        XCTAssertTrue(climb.exists, "The hike's climb and heart rate are not shown")
        XCTAssertTrue(web.staticTexts["5.00 km"].waitForExistence(timeout: 30), "The run is not listed beside the hike")
        XCTAssertFalse(web.links.matching(NSPredicate(format: "label CONTAINS %@", "Hike")).firstMatch.exists, "The hike is a link")
        let hike = web.staticTexts["Hike"]
        for _ in 0..<6 where !hike.isHittable { app.swipeUp() }
        screenshot("activity-hike")
    }

    // A run with the link of our watch app belongs to the planned run it names, also when it was stopped early
    func testTreadmillRunOfTheWatchAppIsDone() {
        let app = importScenarios(["treadmillRun"])
        let web = app.webViews
        let row = web.links.matching(NSPredicate(format: "label CONTAINS %@ AND label CONTAINS %@", "Easy run", "5.00 km")).firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 60), "The treadmill run does not have the name of its planned run")
        row.tap()
        XCTAssertTrue(
            web.staticTexts["The distance comes from the speed you set."].waitForExistence(timeout: 10),
            "The run does not say where its distance comes from")
        screenshot("activity-treadmill")
        web.links["Back to Activity"].tap()
        XCTAssertTrue(row.waitForExistence(timeout: 10), "Activity did not open again")
        web.links["Today"].tap()
        XCTAssertTrue(
            web.switches.matching(NSPredicate(format: "label CONTAINS %@ AND label ENDSWITH %@", "Easy run", ", done")).firstMatch
                .waitForExistence(timeout: 10), "Today's run is not done")
        XCTAssertFalse(web.buttons["Log run"].exists, "A run that is done can't be logged again")
        screenshot("activity-treadmill-today")
    }
}
