import XCTest
@testable import TreadmillRun

private struct Seeded: RandomNumberGenerator {
    var state: UInt64
    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}

final class RunPiecesTests: XCTestCase {
    func testLeavesOutPausesAndSplitsAtSpeedsAndSteps() {
        var run = log(plan([
            step(.run, .time(seconds: 100), kph: 10.8), step(.walk, .time(seconds: 100)),
        ]))
        run.add(.pause, at: at(40))
        run.add(.resume, at: at(60))
        run.add(.speed(kph: 9), at: at(80))
        XCTAssertEqual(run.pieces(from: at(10), to: at(130)), [
            Piece(start: at(10), end: at(40), kph: 10.8, metres: 90),
            Piece(start: at(60), end: at(80), kph: 10.8, metres: 60),
            Piece(start: at(80), end: at(120), kph: 9, metres: 100),
            Piece(start: at(120), end: at(130), kph: 5, metres: 50 / 3.6),
        ])
    }

    func testGivesTheTimeSinceThePlanEndedOnceTheRunnerKeepsRunning() {
        var run = log(easy)
        XCTAssertEqual(run.pieces(from: at(2700), to: at(3000)), [])
        run.add(.keepRunning, at: at(3000))
        XCTAssertEqual(run.pieces(from: at(2700), to: at(3000)).map(\.metres).reduce(0, +), 3000 / 3.6, accuracy: 1e-6)
    }

    func testCountsNoFurtherThanTheEndOfThePlanUntilTheRunnerKeepsRunning() {
        var run = log(easy)
        XCTAssertEqual(run.countedUntil(at(100)), at(100))
        XCTAssertEqual(run.countedUntil(at(3000)), at(2700))
        run.add(.keepRunning, at: at(3000))
        XCTAssertEqual(run.countedUntil(at(3000)), at(3000))
    }

    // Asked all the time while it is written, a run gives the same as asked at the end, and what is
    // written to Health bit by bit is the distance shown
    func testDoesNotDependOnHowOftenItIsAsked() {
        for seed in 1...100 {
            var random = Seeded(state: UInt64(seed))
            var run = log(seed % 2 == 0 ? intervals : easy)
            var shown: [(Date, RunState)] = []
            var written = 0.0
            var writtenUntil = t0
            var last = 0.0
            for second in 1...900 {
                let now = at(Double(second) * 5)
                if Int.random(in: 0..<30, using: &random) == 0 {
                    let events: [RunEvent] = [
                        .speed(kph: Double.random(in: 1...25, using: &random)), .backToPlanned, .pause, .resume, .resume,
                        .nextStep, .keepRunning,
                    ]
                    let event = events.randomElement(using: &random)!
                    let moment = now.addingTimeInterval(-Double.random(in: 0..<5, using: &random))
                    run.add(event, at: moment)
                }
                let state = run.state(at: now)
                XCTAssertGreaterThanOrEqual(state.metres, last - 1e-6)
                last = state.metres
                written += run.pieces(from: writtenUntil, to: now).map(\.metres).reduce(0, +)
                writtenUntil = run.countedUntil(now)
                if state.planDoneAt == nil { shown.append((now, state)) }
            }
            let end = at(4500)
            for (time, state) in shown { XCTAssertEqual(run.state(at: time), state, "seed \(seed)") }
            let once = run.pieces(from: t0, to: end).map(\.metres).reduce(0, +)
            XCTAssertEqual(once, run.state(at: end).metres, accuracy: 1e-3, "seed \(seed)")
            XCTAssertEqual(written, once, accuracy: 1e-3, "seed \(seed)")
            let (steps, _, extra) = run.finishedSteps(at: end)
            let sum = steps.map(\.distanceM).reduce(0, +) + (extra?.distanceM ?? 0)
            XCTAssertEqual(sum, once, accuracy: 1e-3, "seed \(seed)")
        }
    }
}
