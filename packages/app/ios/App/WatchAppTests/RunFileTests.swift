import TreadmillRun
import XCTest
@testable import WatchApp

final class RunFileTests: XCTestCase {
    private let file = RunFile(url: URL.temporaryDirectory.appending(path: "\(UUID()).json"))

    override func tearDown() { try? file.delete() }

    func testKeepsARunAsItWas() throws {
        XCTAssertNil(try file.read())
        var log = RunRecordLog(id: UUID(), plan: runWalk, start: at(0.123456), walkKph: 5)
        log.add(.speed(kph: 11.8), at: at(10.987654))
        var run = StoredRun(log: log)
        run.seen = [UUID()]
        run.writtenUntil = at(20.111111)
        run.endedAt = at(30.222222)
        try file.write(run)
        XCTAssertEqual(try file.read(), run)
        try file.delete()
        XCTAssertNil(try file.read())
        XCTAssertNoThrow(try file.delete())
    }

    // An atomic write makes a new file each time
    func testIsLeftOutOfTheBackup() throws {
        let isLeftOut = { (url: URL) in
            try URL(fileURLWithPath: url.path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
        }
        let run = StoredRun(log: RunRecordLog(id: UUID(), plan: easy, start: t0, walkKph: 5))
        for _ in 1...2 {
            try file.write(run)
            XCTAssertEqual(try isLeftOut(file.url), true)
        }
        // One that an older version wrote
        try file.delete()
        try Data("no run".utf8).write(to: file.url)
        try file.setAside()
        XCTAssertEqual(try isLeftOut(file.unreadable), true)
        try file.deleteUnreadable()
    }

    func testSaysWhenItCannotBeRead() throws {
        try Data("no run".utf8).write(to: file.url)
        XCTAssertThrowsError(try file.read())
    }
}
