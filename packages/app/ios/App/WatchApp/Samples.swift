#if DEBUG
import SwiftUI
import TreadmillRun

// Every screen with an invented run, for screenshots: SIMCTL_CHILD_SCREEN=<name>, SIMCTL_CHILD_LANGUAGE=hu,
// SIMCTL_CHILD_LARGEST=1 for the largest text of the watch
enum Sample: String, CaseIterable {
    case easy, interval, changing, soon, dimmed, dimmedSoon, paused, open, miles, extra
    case controls, controlsPaused, planDone, finishAsk, discardAsk, saving, failed, rescue, effort

    static var asked: Sample? { ProcessInfo.processInfo.environment["SCREEN"].flatMap(Sample.init) }

    static func step(
        _ code: RunPlan.StepCode, _ goal: RunPlan.Goal, kph: Double? = nil, isLimit: Bool? = nil, effort: Int = 2,
        rep: RunPlan.Rep? = nil, goalUnit: DistanceUnit? = nil
    ) -> RunPlan.Step {
        .init(step: code, goal: goal, goalUnit: goalUnit, kph: kph, isLimit: isLimit, effort: effort, rep: rep)
    }

    static func plan(_ steps: [RunPlan.Step], unit: DistanceUnit = .km) -> RunPlan {
        RunPlan(
            plannedId: "sample", sessionId: "sample", date: "2027-01-05", nameId: "intervals-800",
            name: "Intervals 6 × 800 m", unit: unit, steps: steps)
    }

    static let intervals = plan(
        [step(.warmup, .distance(metres: 2000), kph: 10, isLimit: true)]
            + (1...6).flatMap { n in
                [
                    step(.run, .distance(metres: 800), kph: 12.1, effort: 5, rep: .init(n: n, of: 6)),
                    step(.walk, .time(seconds: 120), effort: 1, rep: .init(n: n, of: 6)),
                ]
            }
            + [step(.cooldown, .distance(metres: 1000), kph: 10, isLimit: true)])
}

struct SampleView: View {
    let sample: Sample
    private let words = Words(language: ProcessInfo.processInfo.environment["LANGUAGE"])
    @State private var recorder = Recorder(store: NoWorkouts(), file: RunFile(url: .temporaryDirectory.appending(path: "sample.json")))

    var body: some View {
        content.environment(\.words, words)
            .environment(\.isLuminanceReduced, isDimmed)
            .dynamicTypeSize(ProcessInfo.processInfo.environment["LARGEST"] == nil ? .large : .accessibility3)
    }

    private var log: RunRecordLog {
        let start = Date(timeIntervalSince1970: 1_797_000_000)
        var plan = Sample.intervals
        switch sample {
        case .easy: plan = Sample.plan([Sample.step(.run, .distance(metres: 7500), kph: 10, isLimit: true)])
        case .open:
            plan = Sample.plan([Sample.step(.run, .open, kph: 9, effort: 3), Sample.step(.walk, .open, effort: 1)])
        case .miles:
            plan = Sample.plan(
                [
                    Sample.step(.run, .distance(metres: 4 * 1609.344), kph: 6.2 * 1.609344, isLimit: true, goalUnit: .mi),
                    Sample.step(.run, .distance(metres: 1609.344), kph: 7.5 * 1.609344, effort: 4, goalUnit: .mi),
                ], unit: .mi)
        default: break
        }
        var log = RunRecordLog(id: UUID(), plan: plan, start: start, walkKph: 5)
        if plan == Sample.intervals { log.add(.speed(kph: 11.8), at: start.addingTimeInterval(1100)) }
        if sample == .paused || sample == .controlsPaused { log.add(.pause, at: start.addingTimeInterval(1552)) }
        return log
    }

    private var isDimmed: Bool { sample == .dimmed || sample == .dimmedSoon }

    private var seconds: Double {
        switch sample {
        case .easy, .miles: 918
        case .open: 192
        case .soon, .dimmedSoon: 1677
        case .planDone, .rescue: 5000
        default: 1557
        }
    }

    @ViewBuilder private var content: some View {
        let run = log.state(at: log.start.addingTimeInterval(seconds))
        let text = RunText(
            run, plan: log.plan, heartRate: sample == .easy ? 145 : 166, words: words, isDimmed: isDimmed)
        switch sample {
        case .easy, .interval, .changing, .soon, .dimmed, .dimmedSoon, .paused, .open, .miles:
            RunFace(
                text: text, stepIndex: run.stepIndex, kph: run.kph, unit: log.plan.unit, isChanging: sample == .changing
            ) { _ in }
        case .extra:
            RunFace(text: extraText, stepIndex: 13, kph: 10, unit: .km) { _ in }
        case .controls, .controlsPaused:
            TabView { ControlsView(recorder: recorder, state: run, text: text) {} }
                .tabViewStyle(.page(indexDisplayMode: .never))
        case .planDone: PlanDoneView(recorder: recorder, text: text)
        case .finishAsk: FinishView(recorder: recorder)
        case .discardAsk: DiscardView(recorder: recorder) {}
        case .saving: SavingView(recorder: recorder)
        case .failed: SavingView(recorder: recorder).task { await failToSave() }
        case .rescue: RescueView(recorder: recorder, text: text)
        case .effort: EffortView { _ in }
        }
    }

    private var extraText: RunText {
        var log = log
        let end = log.start.addingTimeInterval(5000)
        log.add(.keepRunning, at: end)
        return RunText(log.state(at: end), plan: log.plan, heartRate: 151, words: words)
    }

    private func failToSave() async {
        try? await recorder.start(log.plan)
        try? await recorder.finish()
    }
}

// Health for the samples: it never saves
private final class NoWorkouts: WorkoutStore {
    struct Refused: Error {}
    var onChange: ((WorkoutChange) -> Void)?
    func allowAccess() async throws {}
    func begin(at start: Date) async throws {}
    func recoverSession() async throws -> RecoveredSession? { nil }
    func add(_ pieces: [Piece], of run: UUID) async throws {}
    func pause() {}
    func resume() {}
    func save(_ log: RunRecordLog, until end: Date) async throws { throw Refused() }
    func saveWithoutSession(_ log: RunRecordLog, until end: Date) async throws { throw Refused() }
    func hasSaved(_ run: UUID) async throws -> Bool { false }
    func rate(_ effort: Int, of run: UUID) async throws {}
    func discard(_ run: UUID) async throws {}
    func deleteLeftover(from start: Date) async throws -> Bool { false }
    func dropSession() {}
}
#endif
