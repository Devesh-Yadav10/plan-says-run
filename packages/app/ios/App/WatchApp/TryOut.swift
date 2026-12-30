#if DEBUG
import Foundation
import HealthKit
import TreadmillRun

// Records in the simulator without taps, and prints what Health has: SIMCTL_CHILD_TRY=run, start, long, crash, finish,
// rescue, discard, check, or today: the run the phone sent for today, to its end. With it, SIMCTL_CHILD_SLOWER=2 goes
// 0.3 slower at the start of step 2 (they count from 0), and SIMCTL_CHILD_EFFORT=7 rates it
enum TryOut {
    @MainActor static func run(_ recorder: Recorder, _ store: RunStore) async {
        let environment = ProcessInfo.processInfo.environment
        guard let name = environment["TRY"] else { return }
        let steps = [
            Sample.step(.run, .time(seconds: 12), kph: 12, effort: 5, rep: .init(n: 1, of: 2)),
            Sample.step(.walk, .time(seconds: 12), effort: 1, rep: .init(n: 1, of: 2)),
        ]
        func wait(_ seconds: Double) async { try? await Task.sleep(for: .seconds(seconds)) }
        func say(_ text: String) { print("TRY \(text)") }
        func start() async {
            do { try await recorder.start(Sample.plan(steps)) } catch { say("start failed: \(error)") }
        }
        say("\(name): phase \(recorder.phase), \(recorder.state?.metres ?? -1) m")
        switch name {
        case "run": // 12 s, a pause of 4 s, and 5 s of waiting after the plan
            await start()
            await wait(5)
            recorder.add(.speed(kph: 9))
            await wait(2)
            recorder.add(.pause)
            await wait(4)
            recorder.add(.resume)
            await wait(24)
            say("at the end: \(recorder.state?.phase.rawValue ?? "none"), \(recorder.state?.metres ?? -1) m")
            do { try await recorder.finish() } catch { say("finish failed: \(error)") }
            await recorder.rate(7)
        case "crash":
            await start()
            await wait(8)
            say("before the crash \(recorder.state?.metres ?? -1) m")
            abort()
        case "start":
            await start()
            await wait(8)
            say("running \(recorder.state?.metres ?? -1) m")
        case "long": // to try the buttons by hand
            try? await recorder.start(Sample.intervals)
        case "today":
            guard case .runs(let next?, _, _, _) = store.page(at: .now) else { return say("no run for today") }
            do { try await recorder.start(next.treadmill) } catch { say("start failed: \(error)") }
            var slower = environment["SLOWER"].flatMap(Int.init)
            while recorder.phase == .running, let state = recorder.state, state.phase != .planDone {
                if state.stepIndex == slower {
                    slower = nil
                    recorder.add(.speed(kph: state.kph - 0.3))
                }
                await wait(0.2)
            }
            do { try await recorder.finish() } catch { say("finish failed: \(error)") }
            await recorder.rate(environment["EFFORT"].flatMap(Int.init))
        case "discard":
            if recorder.phase == .idle { await start() }
            await wait(7)
            await recorder.discard()
        case "finish":
            await wait(3)
            say("before the end \(recorder.state?.metres ?? -1) m")
            do { try await recorder.finish() } catch { say("finish failed: \(error)") }
        case "rescue":
            do { try await recorder.saveRescued() } catch { say("rescue failed: \(error)") }
        default: break
        }
        await wait(1)
        await report(say)
    }

    @MainActor private static func report(_ say: @MainActor (String) -> Void) async {
        let health = HKHealthStore()
        do {
            let own = HKQuery.predicateForObjects(from: .default())
            let all = try await HKSampleQueryDescriptor(
                predicates: [.quantitySample(type: HealthAccess.distance, predicate: own)], sortDescriptors: []
            ).result(for: health)
            say("own distance in Health: \(all.count) samples, \(all.reduce(0) { $0 + $1.quantity.doubleValue(for: .meter()) }) m")
            let workouts = try await HKSampleQueryDescriptor(
                predicates: [.workout(own)], sortDescriptors: [SortDescriptor(\.startDate)]
            ).result(for: health)
            for workout in workouts {
                let metres = workout.statistics(for: HealthAccess.distance)?.sumQuantity()?.doubleValue(for: .meter()) ?? -1
                let inside = try await HKSampleQueryDescriptor(
                    predicates: [.quantitySample(type: HealthAccess.distance, predicate: HKQuery.predicateForObjects(from: workout))],
                    sortDescriptors: []
                ).result(for: health)
                let related = HKQuery.predicateForWorkoutEffortSamplesRelated(workout: workout, activity: nil)
                let efforts = try await HKSampleQueryDescriptor(
                    predicates: [.quantitySample(type: HealthAccess.effort, predicate: related)], sortDescriptors: []
                ).result(for: health)
                say("""
                    workout \(workout.startDate.formatted(.iso8601)), \(workout.endDate.timeIntervalSince(workout.startDate)) s \
                    from start to end, \(workout.duration) s moving, \(metres) m, \(inside.count) distance samples, effort \
                    \(efforts.map { $0.quantity.doubleValue(for: .appleEffortScore()) }), \
                    kinds \(workout.allStatistics.keys.map { $0.identifier.dropFirst(24) }.sorted()), \
                    link \(workout.metadata?[LinkKey.metadata] ?? "none")
                    """)
            }
        } catch { say("report failed: \(error)") }
        say("done")
    }
}
#endif
