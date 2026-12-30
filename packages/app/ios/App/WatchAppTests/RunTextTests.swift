import TreadmillRun
import XCTest
@testable import WatchApp

final class RunTextTests: XCTestCase {
    private let intervals = plan(
        [step(.warmup, .distance(metres: 2000), kph: 10, isLimit: true)]
            + (1...6).flatMap { n in
                [
                    step(.run, .distance(metres: 800), kph: 12.1, effort: 5, rep: .init(n: n, of: 6)),
                    step(.walk, .time(seconds: 120), effort: 1, rep: .init(n: n, of: 6)),
                ]
            }
            + [step(.cooldown, .distance(metres: 1000), kph: 10, isLimit: true)])

    private func log(_ plan: RunPlan) -> RunRecordLog { RunRecordLog(id: UUID(), plan: plan, start: t0, walkKph: 5) }

    // 100 s into rep 1, which began at 720 s
    private var rep: RunRecordLog { log(intervals) }

    private func text(
        _ log: RunRecordLog, at seconds: Double, heartRate: Double? = nil, language: String = "en", isDimmed: Bool = false
    ) -> RunText {
        RunText(
            log.state(at: at(seconds)), plan: log.plan, heartRate: heartRate, words: Words(language: language),
            isDimmed: isDimmed)
    }

    func testAnEasyRun() {
        let text = text(log(plan([step(.run, .distance(metres: 7500), kph: 10, isLimit: true)])), at: 918, heartRate: 145)
        XCTAssertEqual(text.title, "Easy")
        XCTAssertEqual(text.speed, "10.0")
        XCTAssertEqual(text.unit, "km/h at most")
        XCTAssertEqual(text.left, .init(before: "", value: "4.95 km", after: "left"))
        XCTAssertNil(text.next)
        XCTAssertEqual(text.figures, ["2.55 km", "15:18", "♥ 145"])
        XCTAssertEqual(text.effort, 2)
        XCTAssertNil(text.soon)
    }

    func testARepWithAChangedSpeed() {
        var run = rep
        run.add(.speed(kph: 11.8), at: at(720))
        let text = text(run, at: 836)
        XCTAssertEqual(text.title, "Rep 1 of 6")
        XCTAssertEqual(text.speed, "11.8")
        XCTAssertEqual(text.unit, "km/h · plan 12.1")
        XCTAssertEqual(text.left?.value, "420 m")
        XCTAssertEqual(text.next, "Next: walk at 5.0")
        XCTAssertEqual(text.figures, ["2.38 km", "13:56"])
        XCTAssertEqual(text.spoken, "11.8 km/h · plan 12.1. 420 m left. Next: walk at 5.0")
    }

    func testAChangedLimitShowsThePlan() {
        var run = rep
        run.add(.speed(kph: 9.5), at: at(10))
        XCTAssertEqual(text(run, at: 20).unit, "km/h · plan 10.0")
        XCTAssertEqual(text(run, at: 20).title, "Warm-up")
    }

    func testWalkingIsKnownByItsMissingSpeed() {
        let walked = log(plan([step(.warmup, .time(seconds: 300), effort: 1), step(.run, .open, kph: 9)]))
        XCTAssertEqual(text(walked, at: 24).title, "Walk")
        XCTAssertEqual(text(walked, at: 24).unit, "km/h")
        XCTAssertEqual(text(walked, at: 24).left?.value, "4:36")
        XCTAssertEqual(text(walked, at: 24).next, "Next: run at 9.0")
    }

    func testTheLastTenSeconds() throws {
        let end = 720 + 800 * 3.6 / 12.1
        let text = text(rep, at: end - 7.5)
        let soon = try XCTUnwrap(text.soon)
        XCTAssertEqual(soon.now, "12.1 km/h now")
        XCTAssertEqual(soon.title, "Walk in")
        XCTAssertEqual(soon.seconds, "8")
        XCTAssertEqual(soon.speed, "5.0")
        XCTAssertEqual(soon.effort, 1)
        XCTAssertEqual(soon.spoken, "Walk in 8 seconds, 5.0 km/h")
        XCTAssertEqual(text.left?.value, "26 m")
    }

    func testTheLastStepHasNothingToAnnounce() {
        XCTAssertNil(text(log(easy), at: 355).soon)
    }

    func testPaused() {
        var run = rep
        run.add(.pause, at: at(1000))
        let text = text(run, at: 1100)
        XCTAssertEqual(text.title, "Paused")
        XCTAssertEqual(text.speed, "5.0")
        XCTAssertTrue(text.isPaused)
    }

    func testAfterThePlan() {
        var run = log(easy)
        XCTAssertEqual(text(run, at: 400).total, "1.00 km")
        XCTAssertEqual(text(run, at: 400).time, "6:00")
        run.add(.keepRunning, at: at(400))
        let text = text(run, at: 540)
        XCTAssertEqual(text.title, "After the plan")
        XCTAssertEqual(text.unit, "km/h")
        XCTAssertEqual(text.left, .init(before: "", value: "500 m", after: "more"))
        XCTAssertNil(text.next)
        XCTAssertEqual(text.figures, ["1.50 km", "9:00"])
    }

    func testAnOpenStepCountsUp() {
        let text = text(log(plan([step(.run, .open, kph: 9), step(.walk, .open)])), at: 192)
        XCTAssertEqual(text.left, .init(before: "", value: "3:12", after: "so far"))
        XCTAssertEqual(text.next, "Next: walk at 5.0")
    }

    func testMiles() {
        let kph = 1.609344
        let run = log(plan(
            [
                step(.run, .distance(metres: 3 * 1609.344), kph: 6 * kph, isLimit: true, goalUnit: .mi),
                step(.run, .distance(metres: 800), kph: 7.5 * kph, effort: 5, rep: .init(n: 1, of: 2)),
                step(.walk, .time(seconds: 60), effort: 1, rep: .init(n: 1, of: 2)),
            ], unit: .mi))
        XCTAssertEqual(text(run, at: 600).speed, "6.0")
        XCTAssertEqual(text(run, at: 600).unit, "mph at most")
        XCTAssertEqual(text(run, at: 600).left?.value, "2.00 mi")
        XCTAssertEqual(text(run, at: 600).figures.first, "1.00 mi")
        XCTAssertEqual(text(run, at: 600).next, "Next: run at 7.5")
        XCTAssertEqual(text(run, at: 1810).left?.value, "770 m") // a track rep keeps its metres
        XCTAssertEqual(text(run, at: 1810).next, "Next: walk at 3.1")
    }

    func testHungarianAndGerman() {
        var run = rep
        run.add(.speed(kph: 11.8), at: at(720))
        let hu = text(run, at: 836, language: "hu")
        XCTAssertEqual(hu.title, "1/6. ismétlés")
        XCTAssertEqual(hu.speed, "11,8")
        XCTAssertEqual(hu.unit, "km/h · terv: 12,1")
        XCTAssertEqual(hu.left, .init(before: "még", value: "420 m", after: ""))
        XCTAssertEqual(hu.next, "Utána: séta, 5,0")
        let de = text(run, at: 836, language: "de")
        XCTAssertEqual(de.title, "Wdh. 1 von 6")
        XCTAssertEqual(de.left, .init(before: "noch", value: "420 m", after: ""))
        XCTAssertEqual(de.next, "Danach: Gehen, 5,0")
        XCTAssertEqual(de.figures.first, "2,38 km")
        XCTAssertEqual(text(rep, at: 720 + 800 * 3.6 / 12.1 - 3, language: "hu").soon?.title, "Jön: séta")
    }

    func testFallsBackToALanguageItHas() {
        XCTAssertEqual(Words(language: "fr")("save"), "Save")
        XCTAssertEqual(Words(language: "hu-HU")("save"), "Mentés")
    }

    func testALoweredWristShowsNoSeconds() {
        XCTAssertEqual(text(rep, at: 1000, isDimmed: true).left?.value, "2 min")
        XCTAssertEqual(text(rep, at: 1060, isDimmed: true).left?.value, "< 1 min")
        XCTAssertEqual(text(log(plan([step(.run, .open, kph: 9)])), at: 192, isDimmed: true).left?.value, "3 min")
    }

    func testALoweredWristShowsNoPlannedSpeed() {
        var log = rep
        log.add(.speed(kph: 11.8), at: at(100))
        XCTAssertNotEqual(text(log, at: 110).unit, "km/h")
        XCTAssertEqual(text(log, at: 110, isDimmed: true).unit, "km/h")
    }

    func testRepsInMetresStayInMetresInAPlanInMiles() {
        for (metres, left) in [(1000.0, "1000 m"), (1200, "1200 m")] {
            let log = log(plan([step(.run, .distance(metres: metres), kph: 12)], unit: .mi))
            XCTAssertEqual(text(log, at: 0).left?.value, left)
        }
    }

    // What is left never says less than it is, and the distance never more
    func testRounding() {
        XCTAssertEqual(text(log(easy), at: 0.5).left?.value, "1.00 km")
        XCTAssertEqual(text(log(easy), at: 4).left?.value, "990 m")
        XCTAssertEqual(text(log(easy), at: 359.9).left?.value, "1 m")
        XCTAssertEqual(text(log(easy), at: 359.9).figures.first, "0.99 km")
        XCTAssertEqual(text(log(easy), at: 360).total, "1.00 km")
        let long = log(plan([step(.run, .distance(metres: 30_000), kph: 10)]))
        XCTAssertEqual(text(long, at: 3725).figures[1], "1:02:05")
    }

    func testTheHeartRateIsReadOut() {
        XCTAssertEqual(text(rep, at: 10, heartRate: 144.6).spokenFigures, "0.02 km, 0:10, Heart rate 145")
    }
}
