import XCTest

// What the web tests cannot cover: the web view opens the real file picker for a zip, and the page is
// still there after it. No zip is on a fresh simulator, so a whole import is a check on a phone.
final class RunnaImportTests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    func testChoosingTheZipOpensTheFilePicker() {
        let app = openSettingsPage("Your data")
        openSubpage(app, "Bring your data from Runna")
        XCTAssertTrue(
            app.webViews.staticTexts["Bring your training along"].waitForExistence(timeout: 10),
            "The import page did not open")
        tap(app, "Choose the zip")
        let cancel = app.buttons["Cancel"].firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 20), "The file picker did not open")
        screenshot("File picker for the zip")
        cancel.tap()
        XCTAssertTrue(cancel.waitForNonExistence(timeout: 20), "The file picker did not close")
        XCTAssertTrue(
            app.webViews.buttons["Choose the zip"].waitForExistence(timeout: 10),
            "The import page is gone after the file picker")
    }
}
