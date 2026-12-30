import XCTest
@testable import TreadmillRun

final class RunStateTests: XCTestCase {
    func testEndsAnEasyRunAtItsDistance() {
        let run = log(easy)
        XCTAssertEqual(run.state(at: at(2699)).phase, .running)
        let done = run.state(at: at(2700))
        XCTAssertEqual(done.phase, .planDone)
        XCTAssertEqual(done.planDoneAt, at(2700))
        XCTAssertEqual(done.metres, 7500, accuracy: 1e-6)
        XCTAssertEqual(done.movingS, 2700, accuracy: 1e-6)
    }

    func testShowsWhatIsLeftInTheMeasureOfTheGoal() {
        let state = log(easy).state(at: at(900))
        XCTAssertEqual(state.metres, 2500, accuracy: 1e-6)
        XCTAssertEqual(state.stepMetres, 2500, accuracy: 1e-6)
        XCTAssertEqual(state.stepS, 900)
        XCTAssertEqual(state.leftMetres!, 5000, accuracy: 1e-6)
        XCTAssertNil(state.leftS)
        XCTAssertNil(state.next)
        XCTAssertEqual(state.kph, 10)
        XCTAssertEqual(state.plannedKph, 10)

        let (walk, now) = intervalsAtStep(2)
        let resting = walk.state(at: at(now + 30))
        XCTAssertEqual(resting.leftS!, 90, accuracy: 1e-6)
        XCTAssertNil(resting.leftMetres)
        XCTAssertNil(resting.plannedKph)
        XCTAssertEqual(resting.next, RunState.Next(stepIndex: 3, kph: 12.1))
    }

    func testAChangedSpeedCountsFromThatMoment() {
        var run = log(easy)
        run.add(.speed(kph: 9), at: at(1000))
        XCTAssertEqual(run.state(at: at(1000)).metres, 10_000 / 3.6, accuracy: 1e-6)
        XCTAssertEqual(run.state(at: at(1100)).metres, 10_000 / 3.6 + 900 / 3.6, accuracy: 1e-6)
        let end = 1000 + (7500 - 10_000 / 3.6) * 3.6 / 9
        XCTAssertEqual(run.state(at: at(3600)).planDoneAt!.timeIntervalSince(t0), end, accuracy: 1e-5)
    }

    func testAPauseMovesTheEndOfTheStep() {
        var run = log(easy)
        run.add(.pause, at: at(1000))
        let paused = run.state(at: at(1200))
        XCTAssertEqual(paused.phase, .paused)
        XCTAssertEqual(paused.movingS, 1000)
        XCTAssertEqual(paused.kph, 10)
        run.add(.resume, at: at(1300))
        XCTAssertEqual(run.state(at: at(2999)).phase, .running)
        XCTAssertEqual(run.state(at: at(3000)).phase, .planDone)
        XCTAssertEqual(run.state(at: at(3000)).movingS, 2700, accuracy: 1e-6)
    }

    func testAChangedSpeedStaysForTheSameKindOfStep() {
        var (run, now) = intervalsAtStep(3)
        run.add(.speed(kph: 11.8), at: at(now + 5))
        XCTAssertEqual(run.state(at: at(now + 5)).kph, 11.8)
        XCTAssertEqual(run.state(at: at(now + 5)).plannedKph, 12.1)
        XCTAssertEqual(run.state(at: at(now)).kph, 12.1) // before the change
        now += 10
        for index in 4...12 {
            run.add(.nextStep, at: at(now))
            let state = run.state(at: at(now))
            XCTAssertEqual(state.stepIndex, index)
            XCTAssertEqual(state.kph, index % 2 == 1 ? 11.8 : 5)
            now += 10
        }
        run.add(.nextStep, at: at(now))
        XCTAssertEqual(run.state(at: at(now)).kph, 10) // the cool-down
        XCTAssertEqual(run.finishedSteps(at: at(now)).steps[1].distanceM, 10 * 12.1 / 3.6, accuracy: 1e-6)
    }

    func testGoingBackToPlannedLeavesTheRepsBefore() {
        var (run, now) = intervalsAtStep(3)
        run.add(.speed(kph: 11.8), at: at(now))
        for _ in 4...7 {
            now += 10
            run.add(.nextStep, at: at(now))
        }
        XCTAssertEqual(run.state(at: at(now)).kph, 11.8)
        run.add(.backToPlanned, at: at(now))
        XCTAssertEqual(run.state(at: at(now)).kph, 12.1)
        run.add(.nextStep, at: at(now + 10))
        XCTAssertEqual(run.state(at: at(now + 10)).next, RunState.Next(stepIndex: 9, kph: 12.1))
        XCTAssertEqual(run.finishedSteps(at: at(now + 10)).steps[5].distanceM, 10 * 11.8 / 3.6, accuracy: 1e-6)
    }

    func testAChangedWarmUpLeavesTheRunsAndTheCoolDown() {
        var run = log(intervals)
        run.add(.speed(kph: 9), at: at(5))
        run.add(.nextStep, at: at(10))
        XCTAssertEqual(run.state(at: at(10)).kph, 12.1)
        for i in 2...13 { run.add(.nextStep, at: at(Double(i) * 10)) }
        XCTAssertEqual(run.state(at: at(130)).stepIndex, 13)
        XCTAssertEqual(run.state(at: at(130)).kph, 10)
    }

    func testAllWalkingIsOneKind() {
        let runWalk = plan([
            step(.warmup, .time(seconds: 300), effort: 1),
            step(.run, .time(seconds: 60), kph: 8.6),
            step(.walk, .time(seconds: 90), effort: 1),
            step(.cooldown, .time(seconds: 300), effort: 1),
        ])
        var run = log(runWalk)
        XCTAssertEqual(run.state(at: t0).kph, 5)
        run.add(.speed(kph: 5.5), at: at(10))
        XCTAssertEqual(run.state(at: at(310)).kph, 8.6)
        XCTAssertEqual(run.state(at: at(400)).kph, 5.5)
        XCTAssertEqual(run.state(at: at(500)).kph, 5.5)
    }

    func testWarnsInTheLastTenSeconds() {
        var run = log(easy)
        XCTAssertNil(run.state(at: at(2689.9)).warnS)
        XCTAssertEqual(run.state(at: at(2690)).warnS, 10)
        XCTAssertEqual(run.state(at: at(2690.5)).warnS, 10)
        XCTAssertEqual(run.state(at: at(2691)).warnS, 9)
        XCTAssertEqual(run.state(at: at(2699.9)).warnS, 1)
        XCTAssertNil(run.state(at: at(2700)).warnS)
        run.add(.pause, at: at(2695))
        XCTAssertNil(run.state(at: at(2696)).warnS)

        let (walk, now) = intervalsAtStep(2)
        XCTAssertEqual(walk.state(at: at(now + 112)).warnS, 8)
    }

    func testAnOpenStepOnlyGoesOnByHand() {
        var run = log(plan([step(.run, .open, kph: 9), step(.run, .open, kph: 9)]))
        let state = run.state(at: at(36_000))
        XCTAssertEqual(state.stepIndex, 0)
        XCTAssertNil(state.leftS)
        XCTAssertNil(state.leftMetres)
        XCTAssertNil(state.warnS)
        XCTAssertFalse(run.finishedSteps(at: at(36_000)).isComplete)
        run.add(.nextStep, at: at(36_000))
        XCTAssertEqual(run.state(at: at(72_000)).phase, .running)
        XCTAssertTrue(run.finishedSteps(at: at(72_000)).isComplete)
        run.add(.nextStep, at: at(72_000))
        XCTAssertEqual(run.state(at: at(72_001)).planDoneAt, at(72_000))
    }

    func testNextStepEndsAStepEarly() {
        var run = log(intervals)
        run.add(.nextStep, at: at(100))
        let state = run.state(at: at(110))
        XCTAssertEqual(state.stepIndex, 1)
        XCTAssertEqual(state.stepS, 10, accuracy: 1e-6)
        XCTAssertEqual(state.metres, 1000 / 3.6 + 121 / 3.6, accuracy: 1e-6)
        XCTAssertEqual(run.finishedSteps(at: at(110)).steps.count, 2)
    }

    func testNextStepInAPauseStaysPaused() {
        var run = log(intervals)
        run.add(.pause, at: at(100))
        run.add(.nextStep, at: at(110))
        let state = run.state(at: at(120))
        XCTAssertEqual(state.phase, .paused)
        XCTAssertEqual(state.stepIndex, 1)
        XCTAssertEqual(state.movingS, 100)
        run.add(.resume, at: at(130))
        XCTAssertEqual(run.state(at: at(140)).stepS, 10)
    }

    func testAddsNothingWhileThePlanIsDone() {
        var run = log(easy)
        let atEnd = run.state(at: at(2700))
        XCTAssertEqual(run.state(at: at(2700 + 1200)), atEnd)
        for event in [RunEvent.pause, .resume, .nextStep, .speed(kph: 12), .backToPlanned] {
            XCTAssertFalse(run.add(event, at: at(2800)))
        }
        XCTAssertEqual(run.state(at: at(2700 + 1200)), atEnd)
        XCTAssertEqual(run.pieces(from: at(2700), to: at(3900)), [])
    }

    func testKeepRunningCountsFromTheEndOfThePlan() {
        var run = log(easy)
        run.add(.speed(kph: 9), at: at(900)) // 2500 m, then 2000 s
        run.add(.keepRunning, at: at(2900 + 300))
        let state = run.state(at: at(2900 + 300))
        XCTAssertEqual(state.phase, .extra)
        XCTAssertEqual(state.kph, 9)
        XCTAssertEqual(state.metres, 7500 + 750, accuracy: 1e-4)
        XCTAssertEqual(state.stepS, 300, accuracy: 1e-4)
        XCTAssertEqual(state.stepMetres, 750, accuracy: 1e-4)
        XCTAssertNil(state.plannedKph)
        XCTAssertNil(state.leftMetres)
        XCTAssertEqual(state.planDoneAt!.timeIntervalSince(t0), 2900, accuracy: 1e-5)
        run.add(.pause, at: at(3300))
        XCTAssertEqual(run.state(at: at(3400)).phase, .paused)
        run.add(.resume, at: at(3500))
        run.add(.speed(kph: 10.8), at: at(3500))
        let later = run.finishedSteps(at: at(3600))
        XCTAssertEqual(run.state(at: at(3600)).phase, .extra)
        XCTAssertTrue(later.isComplete)
        XCTAssertEqual(later.steps.count, 1)
        XCTAssertEqual(later.extra!.durationS, 500, accuracy: 1e-4)
        XCTAssertEqual(later.extra!.distanceM, 1000 + 300, accuracy: 1e-3)
    }

    func testKeepRunningAfterTheLastStepWasEndedInAPause() {
        var run = log(easy)
        run.add(.pause, at: at(100))
        run.add(.nextStep, at: at(150))
        XCTAssertEqual(run.state(at: at(160)).phase, .planDone)
        run.add(.keepRunning, at: at(170))
        let state = run.state(at: at(180))
        XCTAssertEqual(state.phase, .extra)
        XCTAssertEqual(state.movingS, 110, accuracy: 1e-6) // nobody ran from 100 to 170
        XCTAssertEqual(state.stepS, 10, accuracy: 1e-6)
        XCTAssertEqual(run.pieces(from: at(100), to: at(180)).map(\.start), [at(170)])
    }

    func testHasNoPlannedSpeedOnceThePlanIsDone() {
        XCTAssertNil(log(easy).state(at: at(2700)).plannedKph)
    }

    func testAnOpenLastStepThatWasNotRunIsNotComplete() {
        var run = log(plan([step(.run, .time(seconds: 60), kph: 9), step(.run, .open, kph: 9)]))
        run.add(.pause, at: at(30))
        run.add(.nextStep, at: at(30))
        XCTAssertFalse(run.finishedSteps(at: at(90)).isComplete)
    }

    func testIgnoresWhatMakesNoSense() {
        var run = log(easy)
        XCTAssertFalse(run.add(.resume, at: at(10)))
        XCTAssertFalse(run.add(.keepRunning, at: at(10)))
        XCTAssertFalse(run.add(.speed(kph: .nan), at: at(10)))
        XCTAssertFalse(run.add(.speed(kph: 10), at: at(10)))
        XCTAssertTrue(run.add(.pause, at: at(10)))
        XCTAssertFalse(run.add(.pause, at: at(11)))
        XCTAssertEqual(run.entries.count, 1)
    }

    func testNeverGoesBackInTime() {
        var run = log(easy)
        run.add(.speed(kph: 9), at: at(100))
        run.add(.speed(kph: 8), at: at(40))
        XCTAssertEqual(run.entries.map(\.at), [at(100), at(100)])
        XCTAssertEqual(run.state(at: at(100)).metres, 1000 / 3.6, accuracy: 1e-6)
        XCTAssertEqual(run.state(at: at(100)).kph, 8)
        XCTAssertEqual(run.state(at: at(-5)).metres, 0)
        var early = log(easy)
        early.add(.pause, at: at(-60))
        XCTAssertEqual(early.entries.map(\.at), [t0])
    }

    func testKeepsSpeedsOnTheGridAndInRange() {
        var run = log(easy)
        run.add(.speed(kph: 9.8499), at: at(1))
        XCTAssertEqual(run.state(at: at(1)).kph, 9.8)
        run.add(.speed(kph: 90), at: at(2))
        XCTAssertEqual(run.state(at: at(2)).kph, 25)
        run.add(.speed(kph: 0), at: at(3))
        XCTAssertEqual(run.state(at: at(3)).kph, 1)
    }

    func testRunsInMiles() {
        let mile = 1.609344
        var run = log(plan([
            step(.run, .distance(metres: 1609.344), kph: 7.5 * mile),
            step(.walk, .time(seconds: 60)),
        ], unit: .mi))
        XCTAssertEqual(run.state(at: at(480)).stepIndex, 1) // a mile at 7.5 mph
        XCTAssertEqual(run.state(at: at(479)).stepIndex, 0)
        XCTAssertEqual(run.state(at: at(480)).kph, 3.1 * mile, accuracy: 1e-9) // 5 km/h on the mph grid
        run.add(.speed(kph: 3.24 * mile), at: at(481))
        XCTAssertEqual(run.state(at: at(481)).kph, 3.2 * mile, accuracy: 1e-9)
    }

    func testGoesOnAfterBeingStoredInEveryPhase() throws {
        var paused = log(intervals)
        paused.add(.speed(kph: 9.7), at: at(60.123))
        paused.add(.pause, at: at(100.456))
        var extra = log(easy)
        extra.add(.keepRunning, at: at(2800))
        let phases: [(RunRecordLog, Double)] = [(log(intervals), 777.7), (paused, 200), (log(easy), 2750), (extra, 2900)]
        for (run, now) in phases {
            var stored = try JSONDecoder().decode(RunRecordLog.self, from: JSONEncoder().encode(run))
            var live = run
            XCTAssertEqual(stored, run)
            XCTAssertEqual(stored.state(at: at(now)), run.state(at: at(now)))
            for event in [RunEvent.resume, .keepRunning, .speed(kph: 8), .nextStep] {
                stored.add(event, at: at(now + 5))
                live.add(event, at: at(now + 5))
            }
            XCTAssertEqual(stored.state(at: at(now + 60)), live.state(at: at(now + 60)))
        }
    }
}
