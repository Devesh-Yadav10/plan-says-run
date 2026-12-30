import HealthKit
import XCTest
@testable import WatchApp

final class BundleTests: XCTestCase {
    private func info(_ key: String) -> String? { Bundle.main.object(forInfoDictionaryKey: key) as? String }

    func testBelongsToTheIPhoneApp() throws {
        let companion = try XCTUnwrap(info("WKCompanionAppBundleIdentifier"))
        XCTAssertEqual(Bundle.main.bundleIdentifier, companion + ".watchkitapp")
    }

    func testRunsInTheBackgroundDuringAWorkout() {
        XCTAssertEqual(Bundle.main.object(forInfoDictionaryKey: "WKBackgroundModes") as? [String], ["workout-processing"])
    }

    func testHoldsTheComplication() throws {
        let plugIns = try XCTUnwrap(Bundle.main.builtInPlugInsURL)
        let complication = try XCTUnwrap(Bundle(url: plugIns.appending(path: "WatchComplication.appex")))
        XCTAssertEqual(complication.bundleIdentifier, try XCTUnwrap(Bundle.main.bundleIdentifier) + ".widget")
        // Apple refuses an app whose parts have different versions
        for key in ["CFBundleShortVersionString", "CFBundleVersion"] {
            XCTAssertEqual(complication.object(forInfoDictionaryKey: key) as? String, try XCTUnwrap(info(key)))
        }
    }
}

final class HealthAccessTests: XCTestCase {
    // Health keeps one answer for the iPhone app and the watch app, the newest: what the watch only asks to write,
    // the iPhone would have to ask for again to read
    func testAsksToReadAllThatItWrites() {
        let read = Set(HealthAccess.toRead.map { $0.identifier })
        XCTAssertEqual(Set(HealthAccess.toShare.map { $0.identifier }).subtracting(read), [])
    }
}
