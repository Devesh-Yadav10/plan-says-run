import Foundation
import TreadmillRun
import WatchRuns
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

// What the phone sends, for runs by planned id and day
func message(
    _ runs: [(id: String, date: String)], choice: String = "outdoor", ids: [String: UUID] = [:],
    inWorkoutApp: Bool = true, language: String = "en", at time: Date
) throws -> Data {
    let steps = [["goal": ["type": "distance", "metres": 7500], "purpose": "work", "name": "Run"]]
    let raw = try runs.map { run -> [String: Any] in
        let plan = RunPlan(
            plannedId: run.id, sessionId: run.id, date: run.date, nameId: "easy", name: "Easy run", unit: .km,
            steps: [step(.run, .distance(metres: 7500), kph: 10, isLimit: true)])
        return [
            "sessionId": run.id, "choice": choice,
            "run": try JSONSerialization.jsonObject(with: JSONEncoder().encode(plan)),
            "outdoor": [
                "sessionId": run.id, "date": run.date, "name": "Easy run", "location": "outdoor",
                "blocks": [["repeat": 1, "steps": steps]],
            ],
        ]
    }
    let all = Dictionary(uniqueKeysWithValues: runs.map { ($0.id, ids[$0.id] ?? UUID()) })
    return try WatchRunList.data(raw, ids: all, inWorkoutApp: inWorkoutApp ? Set(all.values) : [], language: language, at: time)
}
