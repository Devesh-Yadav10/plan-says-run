import XCTest
@testable import TreadmillRun

// What the watch writes, for the TypeScript tests too. WRITE_FIXTURES=1 writes the files anew
final class FixtureTests: XCTestCase {
    private let folder = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("fixtures")

    private func check(_ value: some Encodable, _ name: String) throws {
        let file = folder.appendingPathComponent(name)
        let encoder = RunJSON.encoder
        encoder.outputFormatting.insert(.prettyPrinted)
        let written = try encoder.encode(value) + Data("\n".utf8)
        if ProcessInfo.processInfo.environment["WRITE_FIXTURES"] != nil { try written.write(to: file) }
        XCTAssertEqual(String(decoding: written, as: UTF8.self), try String(contentsOf: file, encoding: .utf8))
    }

    // In rep 3, after going down to 11.8 in rep 2
    private var run: RunRecordLog {
        var run = log(intervals)
        run.add(.speed(kph: 11.8), at: at(720 + 238 + 120 + 40))
        return run
    }

    func testThePlan() throws { try check(intervals, "plan.json") }

    func testALiveMessage() throws {
        let command = UUID(uuidString: "0E984725-C51C-4BF4-9960-E1C80E27ABA0")!
        let message = LiveMessage(run, number: 1500, at: at(1500), heartRate: 166, seen: [command], ended: nil)
        XCTAssertEqual(message.state.stepIndex, 5)
        try check(message, "state.json")
    }

    func testAPressOnThePhone() throws {
        let id = UUID(uuidString: "0E984725-C51C-4BF4-9960-E1C80E27ABA0")!
        try check(Command(id: id, runId: run.id, number: 1500, stepIndex: 5, kind: .slower), "command.json")
    }

    func testTheLink() throws { try check(RunLink(run, at: at(1500)), "link.json") }
}
