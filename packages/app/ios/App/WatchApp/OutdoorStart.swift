import WatchRuns
import WorkoutKit

// An outdoor run is recorded by Apple's Workout app, with the plan id that the phone knows it by
enum OutdoorStart {
    static func plan(_ run: WatchRunList.Run) throws -> WorkoutPlan {
        WorkoutPlan(.custom(try makeCustomWorkout(run.outdoor)), id: run.planId)
    }

    static func open(_ run: WatchRunList.Run) async throws { try await plan(run).openInWorkoutApp() }
}
