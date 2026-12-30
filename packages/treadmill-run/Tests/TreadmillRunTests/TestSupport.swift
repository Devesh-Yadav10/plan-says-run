import Foundation
import XCTest
@testable import TreadmillRun

let t0 = Date(timeIntervalSince1970: 1_797_000_000)
func at(_ seconds: Double) -> Date { t0.addingTimeInterval(seconds) }

func step(
    _ code: RunPlan.StepCode, _ goal: RunPlan.Goal, kph: Double? = nil, isLimit: Bool? = nil, effort: Int = 2,
    rep: RunPlan.Rep? = nil
) -> RunPlan.Step {
    RunPlan.Step(step: code, goal: goal, goalUnit: nil, kph: kph, isLimit: isLimit, effort: effort, rep: rep)
}

func plan(_ steps: [RunPlan.Step], unit: DistanceUnit = .km) -> RunPlan {
    RunPlan(
        plannedId: "2026-12-15-run-0", sessionId: "2026-12-15-run-0", date: "2026-12-15", nameId: "intervals-800",
        name: "Intervals 6 × 800 m", unit: unit, steps: steps)
}

func log(_ plan: RunPlan, walkKph: Double = 5) -> RunRecordLog {
    RunRecordLog(id: UUID(uuidString: "6F9619FF-8B86-4011-B42D-00C04FC964FF")!, plan: plan, start: t0, walkKph: walkKph)
}

let easy = plan([step(.run, .distance(metres: 7500), kph: 10, isLimit: true)])

// 2 km, 6 × 800 m with 2 minutes of walking, 1 km. Step 1 is rep 1, step 2 its walk
let intervals = plan(
    [step(.warmup, .distance(metres: 2000), kph: 10, isLimit: true)]
        + (1...6).flatMap { n in
            [
                step(.run, .distance(metres: 800), kph: 12.1, effort: 5, rep: .init(n: n, of: 6)),
                step(.walk, .time(seconds: 120), effort: 1, rep: .init(n: n, of: 6)),
            ]
        }
        + [step(.cooldown, .distance(metres: 1000), kph: 10, isLimit: true)])

// The log with next step pressed every 10 seconds, until `index` is running
func intervalsAtStep(_ index: Int) -> (log: RunRecordLog, now: Double) {
    var run = log(intervals)
    for i in 0..<index { run.add(.nextStep, at: at(Double(i + 1) * 10)) }
    return (run, Double(index) * 10)
}
