import WatchRuns
import WorkoutKit

// An outdoor run is recorded by Apple's Workout app, with the plan id that the phone knows it by
enum OutdoorStart {
    static func plan(_ run: WatchRunList.Run) throws -> WorkoutPlan {
        WorkoutPlan(.custom(try makeCustomWorkout(run.outdoor)), id: run.planId)
    }

    // What to do when Apple's app can't be opened, as a key of Words
    static func advice(_ run: WatchRunList.Run) -> String {
        // The phone puts only outdoor runs into Apple's app, and not every one gets there
        guard run.choice == .outdoor else { return "outdoor.notThere" }
        return run.isInWorkoutApp == false ? "outdoor.notSent" : "outdoor.there"
    }

    static func open(_ run: WatchRunList.Run) async throws { try await plan(run).openInWorkoutApp() }
}
