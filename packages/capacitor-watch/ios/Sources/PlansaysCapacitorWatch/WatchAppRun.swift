import Capacitor
import Foundation
import TreadmillRun

// What a workout in Health is to our watch app
enum WatchAppRun: Equatable {
    case linked(RunLink)
    // Saved by the system after a crash or a restart, without a distance. The watch app has the run itself, saves it
    // when the runner says so, and deletes this one
    case lostSession
    // From another app, or with a link this version can't read
    case plain

    var isLinked: Bool { if case .linked = self { true } else { false } }

    // The session of a run from before a reset is deleted, and a new plan can have one with the same id. Such a run
    // counts like one from the Workout app
    func read(afterReset isFromBefore: Bool) -> WatchAppRun { isFromBefore && isLinked ? .plain : self }
}

func watchAppRun(from bundleId: String, metadata: [String: Any]?, app: String) -> WatchAppRun {
    guard isWatchApp(bundleId, of: app) else { return .plain }
    guard let value = metadata?[LinkKey.metadata] else { return .lostSession }
    guard let text = value as? String else { return .plain }
    do {
        return .linked(try RunLink(text: text))
    } catch {
        // Not the error itself: it can hold what was in the link
        NSLog("RunImport: the link of a treadmill run not read: \(type(of: error))")
        return .plain
    }
}

// Health on the phone names the iPhone app as the source of what its watch app saved (seen in paired simulators).
// The iPhone app itself saves no workouts
func isWatchApp(_ bundleId: String, of app: String) -> Bool { bundleId == app || bundleId == "\(app).watchkitapp" }

func treadmillObject(_ link: RunLink) -> JSObject {
    [
        "plannedId": link.plannedId,
        "unit": link.unit.rawValue,
        "steps": link.steps.map { ["durationS": $0.durationS, "distanceM": $0.distanceM] as JSObject },
        "isComplete": link.isComplete
    ]
}
