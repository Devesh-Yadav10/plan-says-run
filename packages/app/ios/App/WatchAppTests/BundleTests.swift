import XCTest

final class BundleTests: XCTestCase {
    private func info(_ key: String) -> String? { Bundle.main.object(forInfoDictionaryKey: key) as? String }

    func testBelongsToTheIPhoneApp() throws {
        let companion = try XCTUnwrap(info("WKCompanionAppBundleIdentifier"))
        XCTAssertEqual(Bundle.main.bundleIdentifier, companion + ".watchkitapp")
    }

    func testRunsInTheBackgroundDuringAWorkout() {
        XCTAssertEqual(Bundle.main.object(forInfoDictionaryKey: "WKBackgroundModes") as? [String], ["workout-processing"])
    }
}
