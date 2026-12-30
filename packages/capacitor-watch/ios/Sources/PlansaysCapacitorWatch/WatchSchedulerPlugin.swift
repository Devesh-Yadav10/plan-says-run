import Capacitor
import Foundation
import WatchRuns
import WorkoutKit

@objc(WatchSchedulerPlugin)
public class WatchSchedulerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WatchSchedulerPlugin"
    public let jsName = "WatchScheduler"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAuthorization", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "replaceAll", returnType: CAPPluginReturnPromise)
    ]
    private let link = WatchLink.shared
    // A send may still be checking the list when the page reloads and asks for the next one
    private let sends = OneAtATime()

    override public func load() {
        link.onChange = { [weak self] in self?.notifyListeners("watchChanged", data: [:]) }
    }

    @objc func status(_ call: CAPPluginCall) {
        Task {
            await self.resolveStatus(call, WorkoutScheduler.shared.authorizationState)
        }
    }

    @objc func requestAuthorization(_ call: CAPPluginCall) {
        Task {
            await self.resolveStatus(call, WorkoutScheduler.shared.requestAuthorization())
        }
    }

    @objc func replaceAll(_ call: CAPPluginCall) {
        let sending: WatchSending
        do {
            sending = try WatchSending(
                workouts: call.getArray("workouts"), watchRuns: call.getArray("watchRuns"),
                language: call.getString("language"), at: .now)
        } catch WatchMappingError.invalid(let message) {
            return call.reject(message, "invalidWorkout")
        } catch {
            return call.reject("could not read the watch workouts: \(error.localizedDescription)", "invalidWorkout", error)
        }

        sends.run { [link] in
            let plans = sending.plans
            // Emptied first, so that it also happens when Apple's app refuses
            let emptied = if let list = sending.list, sending.offered.isEmpty { await link.send(list) } else { WatchLink.Sent.noApp }
            let scheduler = WorkoutScheduler.shared
            guard WorkoutScheduler.isSupported else {
                return call.reject("this device cannot schedule watch workouts", "unsupported")
            }
            let state = await scheduler.authorizationState
            let isAllowed = state == .authorized
            guard !sending.isRefused(in: state) else {
                return call.reject("Plan Says Run is not allowed to schedule workouts", "notAuthorized")
            }
            if isAllowed { await scheduler.removeAllWorkouts() }
            let missing = isAllowed
                ? await WorkoutSending(scheduler: scheduler).send(plans.map { ($0.plan, $0.date) })
                : Set(plans.map(\.plan.id))
            if !missing.isEmpty {
                NSLog("Plan Says Run: %d of %d workouts were not scheduled", missing.count, plans.count)
            }
            // Without a workout this is to remove them all, and our app still has its runs
            if plans.isEmpty && emptied == .failed {
                return call.reject("the watch app was not emptied", "failed")
            }
            var isOffered = false
            if !sending.offered.isEmpty {
                do {
                    if let list = try sending.list(missing: missing) { isOffered = await link.send(list) == .sent }
                } catch { NSLog("Plan Says Run: no list for the watch app: %@", error.localizedDescription) }
            }
            let named = { (id: UUID, sessionId: String) -> JSObject in
                ["sessionId": sessionId, "planId": id.uuidString]
            }
            let sent = { (listed: Bool) in
                plans.filter { missing.contains($0.plan.id) != listed }.map { named($0.plan.id, $0.sessionId) }
            }
            call.resolve([
                "scheduled": sent(true),
                "missing": sent(false),
                "offered": isOffered ? sending.offered.map { named($0.planId, $0.sessionId) } : []
            ])
        }
    }

    private func resolveStatus(_ call: CAPPluginCall, _ state: WorkoutScheduler.AuthorizationState) async {
        let authorization: String
        switch state {
        case .notDetermined: authorization = "notDetermined"
        case .denied: authorization = "denied"
        case .restricted: authorization = "restricted"
        case .authorized: authorization = "authorized"
        @unknown default:
            return call.reject("unknown workout scheduling permission state \(state.rawValue)", "notAuthorized")
        }
        var status: JSObject = ["supported": WorkoutScheduler.isSupported, "authorization": authorization]
        if let watch = await link.watch() {
            status["paired"] = watch.isPaired
            status["watchApp"] = watch.hasApp
        }
        call.resolve(status)
    }
}
