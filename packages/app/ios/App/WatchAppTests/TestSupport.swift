import Foundation
import TreadmillRun
@testable import WatchApp

let t0 = Date(timeIntervalSince1970: 1_797_000_000)
func at(_ seconds: Double) -> Date { t0.addingTimeInterval(seconds) }

func step(
    _ code: RunPlan.StepCode, _ goal: RunPlan.Goal, kph: Double? = nil, isLimit: Bool? = nil, effort: Int = 2,
    rep: RunPlan.Rep? = nil, goalUnit: DistanceUnit? = nil
) -> RunPlan.Step {
    RunPlan.Step(step: code, goal: goal, goalUnit: goalUnit, kph: kph, isLimit: isLimit, effort: effort, rep: rep)
}

func plan(_ steps: [RunPlan.Step], unit: DistanceUnit = .km) -> RunPlan {
    RunPlan(
        plannedId: "2026-12-15-run-0", sessionId: "2026-12-15-run-0", date: "2026-12-15", nameId: "intervals-800",
        name: "Intervals 6 × 800 m", unit: unit, steps: steps)
}

// 1000 m in 360 s
let easy = plan([step(.run, .distance(metres: 1000), kph: 10, isLimit: true)])

// 100 s, 100 s of walking, 100 s
let runWalk = plan([
    step(.run, .time(seconds: 100), kph: 12.1, effort: 5, rep: .init(n: 1, of: 2)),
    step(.walk, .time(seconds: 100), effort: 1, rep: .init(n: 1, of: 2)),
    step(.run, .time(seconds: 100), kph: 12.1, effort: 5, rep: .init(n: 2, of: 2)),
])
