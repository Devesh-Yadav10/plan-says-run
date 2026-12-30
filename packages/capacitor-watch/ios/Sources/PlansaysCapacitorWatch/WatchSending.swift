import Foundation
import WatchRuns
import WorkoutKit

// One request of the web app: the workouts for Apple's Workout app and the runs for our own watch app.
// A run in both has one plan id, so that it is recognised however it was started
struct WatchSending {
    let plans: [(sessionId: String, plan: WorkoutPlan, date: DateComponents)]
    let offered: [(sessionId: String, planId: UUID)]
    let list: Data? // for our watch app, before Apple's has taken any run; nil leaves the one it has
    private let makeList: ((Set<UUID>) throws -> Data)?

    init(workouts: [Any]?, watchRuns: [Any]?, language: String?, at time: Date) throws {
        guard let workouts, JSONSerialization.isValidJSONObject(workouts) else {
            throw WatchMappingError.invalid("workouts must be an array of watch workouts")
        }
        guard let runs = (watchRuns ?? []) as? [[String: Any]] else {
            throw WatchMappingError.invalid("watchRuns must be an array of watch runs")
        }
        let inputs = try decodeWatchWorkouts(JSONSerialization.data(withJSONObject: workouts))
        guard inputs.count <= WorkoutScheduler.maxAllowedScheduledWorkoutCount else {
            throw WatchMappingError.invalid(
                "\(inputs.count) workouts exceed the watch limit of \(WorkoutScheduler.maxAllowedScheduledWorkoutCount)")
        }
        let sessions = runs.compactMap { $0["sessionId"] as? String }
        let ids = Dictionary(sessions.map { ($0, UUID()) }) { first, _ in first }
        plans = try inputs.map { w in
            let id = ids[w.sessionId] ?? UUID()
            return (w.sessionId, WorkoutPlan(.custom(try makeCustomWorkout(w)), id: id), try scheduleDate(w))
        }
        offered = sessions.compactMap { session in ids[session].map { (session, $0) } }
        makeList = watchRuns == nil ? nil : {
            try WatchRunList.data(runs, ids: ids, inWorkoutApp: $0, language: language, at: time)
        }
        list = try makeList?([])
    }

    // missing: the workouts that Apple's app has not taken
    func list(missing: Set<UUID>) throws -> Data? {
        try makeList?(Set(plans.map(\.plan.id)).subtracting(missing))
    }

    // Our own app needs no permission for its runs. Before the runner was asked, nothing can be in Apple's
    // app, so there is nothing to remove from it
    func isRefused(in state: WorkoutScheduler.AuthorizationState) -> Bool {
        if state == .authorized || !offered.isEmpty { return false }
        return state != .notDetermined || !plans.isEmpty
    }
}
