import TreadmillRun
import XCTest
@testable import WatchApp

final class StartTextTests: XCTestCase {
    private let english = Words(language: "en")
    private let intervals = plan(
        [step(.warmup, .distance(metres: 2000), kph: 10, isLimit: true)]
            + (1...6).flatMap { n in
                [
                    step(.run, .distance(metres: 800), kph: 12.1, effort: 5, rep: .init(n: n, of: 6)),
                    step(.walk, .time(seconds: 120), effort: 1, rep: .init(n: n, of: 6)),
                ]
            }
            + [step(.cooldown, .distance(metres: 1500), kph: 10, isLimit: true)])

    func testSaysHowLongTheRunIs() {
        let text = StartText(easy, words: english, isTreadmill: true)
        XCTAssertEqual(text.name, "Intervals 6 × 800 m")
        XCTAssertEqual(text.size, "1 km · 6 min")
        // 3.5 km at 10, 4.8 km at 12.1 and 12 minutes of walking at 5
        XCTAssertEqual(StartText(intervals, words: english, isTreadmill: true).size, "9.3 km · 57 min")
        XCTAssertEqual(StartText(intervals, words: Words(language: "hu"), isTreadmill: true).size, "9,3 km · 57 perc")
    }

    func testSaysNoLengthWhenAStepHasNoEnd() {
        let open = plan([step(.run, .open, kph: 9)])
        XCTAssertNil(StartText(open, words: english, isTreadmill: true).size)
        XCTAssertEqual(StartText(open, words: english, isTreadmill: true).blocks.first?.lines.first?.goal, "open")
    }

    func testHasABarForEachStep() {
        let bars = StartText(intervals, words: english, isTreadmill: true).bars
        XCTAssertEqual(bars.count, 14)
        XCTAssertEqual(bars[0], .init(seconds: 720, effort: 2))
        XCTAssertEqual(bars[2], .init(seconds: 120, effort: 1))
    }

    func testListsRepeatedStepsOnce() {
        let blocks = StartText(intervals, words: english, isTreadmill: true).blocks
        XCTAssertEqual(blocks.map(\.times), [nil, "6 ×", nil])
        XCTAssertEqual(blocks[0].lines.map(\.goal), ["2 km"])
        XCTAssertEqual(blocks[0].lines.map(\.speed), ["10.0 km/h at most"])
        XCTAssertEqual(blocks[1].lines.map(\.goal), ["800 m", "2:00"])
        XCTAssertEqual(blocks[1].lines.map(\.name), ["Hard", "Walk"])
        XCTAssertEqual(blocks[1].lines.map(\.speed), ["12.1 km/h", nil])
        XCTAssertEqual(blocks[2].lines.map(\.goal), ["1.5 km"])
    }

    func testTellsTwoBlocksWithTheSameNumberOfTimesApart() {
        let block = (1...2).map { step(.run, .time(seconds: 60), kph: 12, effort: 4, rep: .init(n: $0, of: 2)) }
        let blocks = StartText(plan(block + block), words: english, isTreadmill: true).blocks
        XCTAssertEqual(blocks.map(\.times), ["2 ×", "2 ×"])
        XCTAssertEqual(blocks.map(\.lines.count), [1, 1])
    }

    func testHasNoTreadmillSpeedsOutdoors() {
        let blocks = StartText(intervals, words: english, isTreadmill: false).blocks
        XCTAssertTrue(blocks.flatMap(\.lines).allSatisfy { $0.speed == nil })
    }

    func testMiles() {
        let miles = plan(
            [step(.run, .distance(metres: 4.5 * 1609.344), kph: 6 * 1.609344, isLimit: true, goalUnit: .mi)], unit: .mi)
        let text = StartText(miles, words: english, isTreadmill: true)
        XCTAssertEqual(text.size, "4.5 mi · 45 min")
        XCTAssertEqual(text.blocks.first?.lines.first?.goal, "4.5 mi")
        XCTAssertEqual(text.blocks.first?.lines.first?.speed, "6.0 mph at most")
    }

    func testNamesTheDay() {
        XCTAssertEqual(StartText.day("2026-12-15", english), "Tuesday")
        XCTAssertEqual(StartText.day("2026-12-15", Words(language: "hu")), "Kedd")
    }
}
