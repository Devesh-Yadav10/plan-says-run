import Foundation
import TreadmillRun

// What the watch says about a run at one moment
struct RunText {
    struct Left: Equatable {
        let before: String
        let value: String
        let after: String

        var spoken: String { [before, value, after].filter { !$0.isEmpty }.joined(separator: " ") }
    }

    // The next speed, in the last ten seconds before it
    struct Soon {
        let now: String
        let title: String
        let seconds: String
        let speed: String
        let unit: String
        let effort: Int
        let spoken: String
    }

    let title: String
    let speed: String
    let unit: String // with the plan's speed when the runner changed it
    let left: Left?
    let next: String?
    let soon: Soon?
    let total: String
    let time: String
    let heart: String?
    let effort: Int
    let isPaused: Bool
    let planned: String? // the plan's speed when the runner changed it
    private let spokenHeart: String?

    var figures: [String] { [total, time] + (heart.map { ["♥ \($0)"] } ?? []) }
    var spoken: String { [unit.isEmpty ? speed : "\(speed) \(unit)", left?.spoken, next].compactMap { $0 }.joined(separator: ". ") }
    var spokenFigures: String { [total, time, spokenHeart].compactMap { $0 }.joined(separator: ", ") }

    init(_ state: RunState, plan: RunPlan, heartRate: Double?, words: Words, isDimmed: Bool = false) {
        let format = RunFormat(words: words, unit: plan.unit)
        let step = plan.steps[state.stepIndex]
        let isInPlan = state.planDoneAt == nil

        effort = step.effort
        isPaused = state.phase == .paused
        if isPaused {
            title = words("paused")
        } else {
            title = isInPlan ? Self.name(step, words) : words("extra")
        }
        speed = format.speed(state.kph)
        planned = state.plannedKph.flatMap { $0 == state.kph ? nil : format.speed($0) }
        if let planned {
            unit = isDimmed ? format.speedUnit : words("speed.plan", format.speedUnit, planned)
        } else if isInPlan, step.isLimit == true {
            unit = words("speed.limit", format.speedUnit)
        } else {
            unit = format.speedUnit
        }

        let isInMetres = step.goalUnit == nil && Self.isTrackDistance(step.goal)
        if !isInPlan {
            left = Self.left("more", format.distance(state.stepMetres, isInMetres: false, rounding: .down), words)
        } else if let metres = state.leftMetres {
            left = Self.left("left", format.distance(metres, isInMetres: isInMetres, rounding: .up), words)
        } else if let seconds = state.leftS {
            left = Self.left("left", isDimmed ? format.minutes(seconds, .up) : format.time(seconds, .up), words)
        } else {
            left = Self.left("soFar", isDimmed ? format.minutes(state.stepS, .down) : format.time(state.stepS, .down), words)
        }

        let following = state.next.map { ($0, plan.steps[$0.stepIndex]) }
        next = following.map { words("next", words("next.\(Self.code($1))"), format.speed($0.kph)) }
        if let (next, step) = following, let seconds = state.warnS {
            let title = words("soon.\(Self.code(step))")
            let speed = format.speed(next.kph)
            soon = Soon(
                now: words("speed.now", "\(self.speed) \(format.speedUnit)"), title: title, seconds: "\(seconds)",
                speed: speed, unit: format.speedUnit, effort: step.effort,
                spoken: "\(title) \(words("countdown", "\(seconds)")), \(speed) \(format.speedUnit)")
        } else {
            soon = nil
        }

        total = format.total(state.metres)
        time = format.time(state.movingS, .down)
        heart = heartRate.map { "\(Int($0.rounded()))" }
        spokenHeart = heart.map { words("heartRate", $0) }
    }

    private static func left(_ key: String, _ value: String, _ words: Words) -> Left {
        let around = words.around(key)
        return Left(before: around.before, value: value, after: around.after)
    }

    // Without a speed it is walked, whatever the step is called
    private static func code(_ step: RunPlan.Step) -> String {
        step.kph == nil ? RunPlan.StepCode.walk.rawValue : step.step.rawValue
    }

    private static func name(_ step: RunPlan.Step, _ words: Words) -> String {
        guard code(step) == RunPlan.StepCode.run.rawValue, let rep = step.rep else { return kind(step, words) }
        return words("rep", "\(rep.n)", "\(rep.of)")
    }

    static func kind(_ step: RunPlan.Step, _ words: Words) -> String {
        words(code(step) == RunPlan.StepCode.run.rawValue ? "effort.\(step.effort)" : code(step))
    }

    // Reps like 800 m stay in metres in a plan in miles
    static func isTrackDistance(_ goal: RunPlan.Goal) -> Bool {
        if case .distance(let metres) = goal { metres < 1609 } else { false }
    }
}

struct RunFormat {
    private static let mile = 1609.344
    private static let tiny = 1e-6 // rounding of sums, not distance

    let words: Words
    let unit: DistanceUnit

    var speedUnit: String { unit == .mi ? "mph" : "km/h" }

    func speed(_ kph: Double) -> String { words.number(unit == .mi ? kph * 1000 / Self.mile : kph, decimals: 1) }

    func total(_ metres: Double) -> String { long(metres, .down) }

    // Under a kilometre in tens of metres, and the last hundred in metres
    func distance(_ metres: Double, isInMetres: Bool, rounding: FloatingPointRoundingRule) -> String {
        if unit == .mi && !isInMetres { return long(metres, rounding) }
        let step = metres < 100 ? 1.0 : 10
        let short = Self.round(metres / step, rounding) * step
        return short < 1000 || unit == .mi ? "\(Int(short)) m" : long(metres, rounding)
    }

    func goal(_ step: RunPlan.Step) -> String {
        switch step.goal {
        case .distance(let metres):
            step.goalUnit == nil && (metres < 1000 || unit == .mi && RunText.isTrackDistance(step.goal))
                ? "\(Int(metres.rounded())) m" : short(metres, decimals: 2)
        case .time(let seconds): time(seconds, .toNearestOrAwayFromZero)
        case .open: words("open")
        }
    }

    // Without zeros at the end
    func short(_ metres: Double, decimals: Int) -> String {
        let size = metres / (unit == .mi ? Self.mile : 1000)
        let digits = size.formatted(
            .number.precision(.fractionLength(0...decimals)).grouping(.never).locale(words.locale))
        return "\(digits) \(unit.rawValue)"
    }

    private func long(_ metres: Double, _ rounding: FloatingPointRoundingRule) -> String {
        let size = unit == .mi ? Self.mile : 1000
        return "\(words.number(Self.round(metres / size * 100, rounding) / 100, decimals: 2)) \(unit.rawValue)"
    }

    func time(_ seconds: Double, _ rounding: FloatingPointRoundingRule) -> String {
        let all = Int(Self.round(seconds, rounding))
        let (hours, minutes, rest) = (all / 3600, all / 60 % 60, all % 60)
        return hours > 0
            ? String(format: "%d:%02d:%02d", hours, minutes, rest) : String(format: "%d:%02d", minutes, rest)
    }

    func minutes(_ seconds: Double, _ rounding: FloatingPointRoundingRule) -> String {
        seconds < 60 ? words("lessThanAMinute") : words("minutes", "\(Int(Self.round(seconds / 60, rounding)))")
    }

    private static func round(_ value: Double, _ rule: FloatingPointRoundingRule) -> Double {
        (value + (rule == .up ? -tiny : tiny)).rounded(rule)
    }
}
