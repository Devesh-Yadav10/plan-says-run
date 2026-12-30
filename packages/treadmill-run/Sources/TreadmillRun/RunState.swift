import Foundation

public struct RunState: Codable, Equatable, Sendable {
    public enum Phase: String, Codable, Sendable { case running, paused, planDone, extra }

    public struct Next: Codable, Equatable, Sendable {
        public var stepIndex: Int
        public var kph: Double

        public init(stepIndex: Int, kph: Double) {
            self.stepIndex = stepIndex
            self.kph = kph
        }
    }

    public var phase: Phase // paused with a planDoneAt: paused after the plan
    public var stepIndex: Int // the last step from planDone on
    public var kph: Double // the speed to set; in a pause the one to go on with
    public var plannedKph: Double? // nil for walking and after the plan
    public var metres: Double
    public var movingS: Double
    public var stepMetres: Double // after the plan: of the running since then
    public var stepS: Double
    public var leftMetres: Double? // only for a goal by distance
    public var leftS: Double? // only for a goal by time
    public var next: Next?
    public var warnS: Int? // 10...1 before a step ends by itself
    public var planDoneAt: Date?
}

// A stretch at one speed, without pauses
public struct Piece: Equatable, Sendable {
    public let start: Date
    public let end: Date
    public let kph: Double
    public let metres: Double
}

public struct FinishedStep: Codable, Equatable, Sendable {
    public var durationS: Double
    public var distanceM: Double

    public init(durationS: Double, distanceM: Double) {
        self.durationS = durationS
        self.distanceM = distanceM
    }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        durationS = try values.decode(Double.self, forKey: .durationS)
        distanceM = try values.decode(Double.self, forKey: .distanceM)
        // At most a day and 1000 km, as in the engine
        guard (0...86_400).contains(durationS), (0...1_000_000).contains(distanceM) else {
            throw DecodingError.dataCorrupted(
                .init(codingPath: values.codingPath, debugDescription: "not a step of a run"))
        }
    }
}

extension RunRecordLog {
    // As the run stood at that time, also when it is before the last event. Keep running counts from
    // the end of the plan, so once it is stored it holds for the time before the answer too
    public func state(at time: Date) -> RunState {
        let replay = Replay(self, until: time)
        let last = plan.steps.count - 1
        let isInPlan = replay.planDoneAt == nil
        let phase: RunState.Phase =
            isInPlan || replay.isExtra ? (replay.isPaused ? .paused : isInPlan ? .running : .extra) : .planDone
        var state = RunState(
            phase: phase,
            stepIndex: replay.index,
            kph: replay.kph,
            plannedKph: isInPlan ? replay.speeds.planned[replay.index] : nil,
            metres: replay.finished.reduce(replay.current.distanceM) { $0 + $1.distanceM },
            movingS: replay.finished.reduce(replay.current.durationS) { $0 + $1.durationS },
            stepMetres: replay.current.distanceM,
            stepS: replay.current.durationS,
            planDoneAt: replay.planDoneAt.map(start.addingTimeInterval))
        guard isInPlan else {
            if phase == .planDone, let step = replay.finished.last {
                state.stepMetres = step.distanceM
                state.stepS = step.durationS
            }
            return state
        }
        switch plan.steps[replay.index].goal {
        case .distance(let metres): state.leftMetres = max(0, metres - state.stepMetres)
        case .time(let seconds): state.leftS = max(0, seconds - state.stepS)
        case .open: break
        }
        if replay.index < last {
            state.next = .init(stepIndex: replay.index + 1, kph: replay.speeds.current[replay.index + 1])
        }
        if phase == .running, let left = replay.secondsLeft, left <= Replay.warningS + Replay.tinyS {
            state.warnS = max(1, Int((left - Replay.tinyS).rounded(.up)))
        }
        return state
    }

    // How far the distance is settled, at most `time`. After the plan nothing counts until the runner
    // keeps running, and then all of it does: what is written may only be marked as written up to here
    public func countedUntil(_ time: Date) -> Date {
        let state = state(at: time)
        guard state.phase == .planDone, let end = state.planDoneAt else { return time }
        return min(time, end)
    }

    public func pieces(from: Date, to: Date) -> [Piece] {
        Replay(self, until: to).stretches.compactMap { stretch in
            let start = max(from, self.start.addingTimeInterval(stretch.from))
            let end = min(to, self.start.addingTimeInterval(stretch.to))
            let seconds = end.timeIntervalSince(start)
            guard seconds > Replay.tinyS else { return nil }
            return Piece(start: start, end: end, kph: stretch.kph, metres: seconds * stretch.kph / 3.6)
        }
    }

    // The steps really run, the one in progress included; one skipped in a pause is there with no time and
    // no distance. Complete: the last step ended, or was run and has no end
    public func finishedSteps(at time: Date) -> (steps: [FinishedStep], isComplete: Bool, extra: FinishedStep?) {
        let replay = Replay(self, until: time)
        let current = replay.current.durationS > 0 ? replay.current : nil
        if replay.planDoneAt != nil { return (replay.finished, true, current) }
        let isInOpenEnd = current != nil && replay.index == plan.steps.count - 1 && plan.steps[replay.index].goal == .open
        return (replay.finished + (current.map { [$0] } ?? []), isInOpenEnd, nil)
    }
}

// Runs the log again from the start. Times are seconds since the start
private struct Replay {
    static let warningS = 10.0
    static let tinyS = 1e-6 // rounding of sums, not time

    struct Stretch {
        let from: Double
        let to: Double
        let kph: Double
    }

    struct Speeds {
        let planned: [Double?]
        var current: [Double]
    }

    private let steps: [RunPlan.Step]
    private let keepsRunning: Bool
    private(set) var speeds: Speeds
    private(set) var index = 0
    private(set) var kph: Double
    private(set) var isPaused = false
    private(set) var isExtra = false
    private(set) var planDoneAt: Double?
    private(set) var current = FinishedStep(durationS: 0, distanceM: 0)
    private(set) var finished: [FinishedStep] = []
    private(set) var stretches: [Stretch] = []
    private var clock = 0.0

    init(_ log: RunRecordLog, until time: Date) {
        steps = log.plan.steps
        keepsRunning = log.entries.contains { $0.event == .keepRunning }
        let planned = steps.map { $0.kph.map(log.plan.unit.onGrid) }
        speeds = Speeds(planned: planned, current: planned.map { $0 ?? log.walkKph })
        kph = speeds.current[0]
        for entry in log.entries where entry.at <= time {
            advance(to: entry.at.timeIntervalSince(log.start))
            apply(entry.event)
        }
        advance(to: time.timeIntervalSince(log.start))
    }

    private var isStopped: Bool { isPaused || (planDoneAt != nil && !isExtra) }

    // Until the step ends by itself at this speed
    var secondsLeft: Double? {
        if planDoneAt != nil { return nil }
        switch steps[index].goal {
        case .distance(let metres): return max(0, metres - current.distanceM) * 3.6 / kph
        case .time(let seconds): return max(0, seconds - current.durationS)
        case .open: return nil
        }
    }

    private mutating func advance(to time: Double) {
        while !isStopped, let left = secondsLeft, clock + left <= time + Self.tinyS {
            move(by: left)
            endStep()
        }
        if !isStopped { move(by: max(0, time - clock)) }
        clock = max(clock, time)
    }

    private mutating func move(by seconds: Double) {
        guard seconds > 0 else { return }
        stretches.append(Stretch(from: clock, to: clock + seconds, kph: kph))
        current.durationS += seconds
        current.distanceM += seconds * kph / 3.6
        clock += seconds
    }

    private mutating func endStep() {
        finished.append(current)
        current = FinishedStep(durationS: 0, distanceM: 0)
        if index + 1 < steps.count {
            index += 1
            kph = speeds.current[index]
        } else {
            planDoneAt = clock
            isExtra = keepsRunning
        }
    }

    private mutating func apply(_ event: RunEvent) {
        switch event {
        case .speed(let kph): setSpeed(kph)
        case .backToPlanned: setSpeed(speeds.planned[index] ?? kph)
        case .pause: isPaused = true
        case .resume: isPaused = false
        case .nextStep: endStep()
        case .keepRunning: isPaused = false // counts from the end of the plan, see endStep; a pause until now stays one
        }
    }

    // For this step and the later ones of its kind
    private mutating func setSpeed(_ kph: Double) {
        self.kph = kph
        if isExtra { return }
        for i in index..<steps.count where steps[i].isSameKind(as: steps[index]) {
            speeds.current[i] = kph
        }
    }
}
