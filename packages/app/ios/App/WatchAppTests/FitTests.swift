import SwiftUI
import TreadmillRun
import XCTest
@testable import WatchApp

// On the smallest watch, 162 points wide, no word may have to shrink below a size that can be read on a run
final class FitTests: XCTestCase {
    private let languages = ["en", "hu", "de"]

    private func assertFits(_ text: String, in width: Double, at size: Double, line: UInt = #line) {
        let needed = (text as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: size, weight: .semibold)]).width
        XCTAssertLessThanOrEqual(needed, width, text, line: line)
    }

    func testTitlesFitBesideTheClock() {
        for words in languages.map(Words.init(language:)) {
            let keys = ["warmup", "cooldown", "walk", "recover", "paused", "extra", "planDone", "rescue"] + (1...5).map { "effort.\($0)" }
            for title in keys.map({ words($0) }) + [words("rep", "12", "12")] { assertFits(title, in: 84, at: 10) }
        }
    }

    func testTheLinesOfARunFit() {
        for words in languages.map(Words.init(language:)) {
            let steps = ["run", "warmup", "cooldown", "walk", "recover"]
            for next in steps.map({ words("next", words("next.\($0)"), words.number(12.1, decimals: 1)) }) {
                assertFits(next, in: 132, at: 11)
            }
            assertFits(words("speed.limit", "km/h"), in: 132, at: 11)
            assertFits(words("speed.plan", "km/h", words.number(12.1, decimals: 1)), in: 132, at: 11)
        }
    }

    func testTheStartPageFits() {
        for words in languages.map(Words.init(language:)) {
            for label in ["treadmill", "outdoor"] { assertFits(words(label), in: 60, at: 10) }
            assertFits(words("start"), in: 137, at: 14)
            assertFits(words("today"), in: 84, at: 14)
        }
    }

    func testButtonsFit() {
        for words in languages.map(Words.init(language:)) {
            let wide = ["pause", "resume", "nextStep", "finish", "keepRunning", "save", "goOn", "discard", "keep", "tryAgain"]
            for label in wide.map({ words($0) }) + [words("backTo", words.number(12.1, decimals: 1))] {
                assertFits(label, in: 137, at: 14)
            }
            assertFits(words("effort.ask"), in: 146, at: 11)
            for label in ["skip", "save"] { assertFits(words(label), in: 60, at: 11) }
        }
    }
}
