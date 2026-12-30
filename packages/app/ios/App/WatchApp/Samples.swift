#if DEBUG
import SwiftUI
import TreadmillRun
import WatchRuns

// Every screen with an invented run, for screenshots: SIMCTL_CHILD_SCREEN=<name>, SIMCTL_CHILD_LANGUAGE=hu,
// SIMCTL_CHILD_LARGEST=1 for the largest text of the watch
enum Sample: String, CaseIterable {
    case easy, interval, changing, soon, dimmed, dimmedSoon, paused, open, miles, extra
    case controls, controlsPaused, planDone, finishAsk, discardAsk, saving, failed, rescue, effort
    case start, startEasy, startDone, startNone, startEmpty, startNever, startUpdate, startSteps, startStepsEnd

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

// Start pages with invented runs, as the phone would send them
extension Sample {
    static let easyRun = plan([step(.run, .distance(metres: 7500), kph: 10, isLimit: true)])

    // The first run is so many days from now
    func list(language: String?) throws -> Data {
        let (names, first): ([(String, RunPlan)], Double) = switch self {
        case .startEmpty: ([], 0)
        case .startEasy: ([(Self.easyName(language), Self.easyRun)], 0)
        case .startNone: ([(Self.easyName(language), Self.easyRun), (Self.intervalsName(language), Self.intervals)], 1)
        default: ([(Self.intervalsName(language), Self.intervals), (Self.easyName(language), Self.easyRun)], 0)
        }
        let runs = try names.enumerated().map { index, run in try Self.run(run.1, name: run.0, inDays: first + 2 * Double(index)) }
        let ids = Dictionary(uniqueKeysWithValues: runs.compactMap { $0["sessionId"] as? String }.map { ($0, UUID()) })
        return try WatchRunList.data(runs, ids: ids, language: language, at: .now)
    }

    private static func intervalsName(_ language: String?) -> String {
        ["de": "800-m-Intervalle", "hu": "800 m-es résztáv"][language] ?? "800 m intervals"
    }

    private static func easyName(_ language: String?) -> String {
        ["de": "Lockerer Lauf", "hu": "Könnyű futás"][language] ?? "Easy run"
    }

    private static func run(_ plan: RunPlan, name: String, inDays days: Double) throws -> [String: Any] {
        let date = Date.now.addingTimeInterval(days * 86_400).formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
        let run = RunPlan(
            plannedId: "run-\(days)", sessionId: "run-\(days)", date: date, nameId: plan.nameId, name: name,
            unit: plan.unit, steps: plan.steps)
        let step: [String: Any] = ["goal": ["type": "distance", "metres": 7500], "purpose": "work", "name": "Run"]
        return [
            "sessionId": run.sessionId, "choice": "treadmill",
            "run": try JSONSerialization.jsonObject(with: JSONEncoder().encode(run)),
            "outdoor": [
                "sessionId": run.sessionId, "date": date, "name": name, "location": "outdoor",
                "blocks": [["repeat": 1, "steps": [step]]],
            ],
        ]
    }
}

struct SampleView: View {
    let sample: Sample
    private let words = Words(language: ProcessInfo.processInfo.environment["LANGUAGE"])
    @State private var runs = RunStore(
        url: .temporaryDirectory.appending(path: "\(UUID()).json"), defaults: UserDefaults(suiteName: UUID().uuidString)!)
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
        case .easy: plan = Sample.easyRun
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
        case .startSteps, .startStepsEnd:
            NavigationStack(path: .constant(["run-0.0"])) {
                Color.black.navigationDestination(for: String.self) { _ in RunDetailView(id: "run-0.0", store: runs) { _ in }
                    .defaultScrollAnchor(sample == .startStepsEnd ? .bottom : .top) }
            }
            .task { fillRuns() }
        case .start, .startEasy, .startDone, .startNone, .startEmpty, .startNever, .startUpdate:
            StartView(store: runs) { _ in }.task { fillRuns() }
        }
    }

    private var extraText: RunText {
        var log = log
        let end = log.start.addingTimeInterval(5000)
        log.add(.keepRunning, at: end)
        return RunText(log.state(at: end), plan: log.plan, heartRate: 151, words: words)
    }

    private func fillRuns() {
        guard sample != .startNever else { return }
        guard sample != .startUpdate else { return runs.receive(Data(#"{"version":99}"#.utf8)) }
        do { runs.receive(try sample.list(language: ProcessInfo.processInfo.environment["LANGUAGE"])) } catch {
            print("no sample runs: \(error)")
        }
        if sample == .startDone { runs.markDone("run-0.0") }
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
    func deleteDistance(of run: UUID) async throws {}
    func deleteLeftover(from start: Date) async throws -> Bool { false }
    func dropSession() {}
}
#endif
