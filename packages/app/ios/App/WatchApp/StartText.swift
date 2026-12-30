import Foundation
import TreadmillRun

// What the start page says about a run
struct StartText {
    struct Bar: Equatable {
        let seconds: Double
        let effort: Int
    }

    // Steps that repeat together, or a single one
    struct Block: Identifiable, Equatable {
        let id: Int
        let times: String?
        let lines: [Line]
    }

    struct Line: Identifiable, Equatable {
        let id: Int
        let goal: String
        let name: String
        let speed: String? // to set on the treadmill
        let effort: Int
    }

    private static let walkKph = 5.0
    private static let openS = 600.0 // a guess, for the width of its bar

    let name: String
    let size: String? // nil when a step has no end
    let bars: [Bar]
    let blocks: [Block]

    init(_ plan: RunPlan, words: Words, isTreadmill: Bool) {
        let format = RunFormat(words: words, unit: plan.unit)
        name = plan.name
        bars = plan.steps.map { Bar(seconds: Self.seconds($0) ?? Self.openS, effort: $0.effort) }
        let seconds = plan.steps.compactMap(Self.seconds)
        if seconds.count < plan.steps.count {
            size = nil
        } else {
            let metres = zip(plan.steps, seconds).map(Self.metres).reduce(0, +)
            let minutes = Int((seconds.reduce(0, +) / 60).rounded())
            size = "\(format.short(metres, decimals: 1)) · \(words("minutes", "\(minutes)"))"
        }
        blocks = Self.blocks(plan.steps, format: format, isTreadmill: isTreadmill)
    }

    // The weekday, as every run is within a week
    static func day(_ date: String, _ words: Words) -> String {
        let parts = date.split(separator: "-").compactMap { Int($0) }
        let calendar = Calendar(identifier: .gregorian)
        guard parts.count == 3,
            let day = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
        else { return date }
        let name = day.formatted(.dateTime.weekday(.wide).locale(words.locale))
        return name.prefix(1).uppercased(with: words.locale) + name.dropFirst()
    }

    private static func seconds(_ step: RunPlan.Step) -> Double? {
        switch step.goal {
        case .distance(let metres): metres * 3.6 / (step.kph ?? walkKph)
        case .time(let seconds): seconds
        case .open: nil
        }
    }

    private static func metres(_ step: RunPlan.Step, _ seconds: Double) -> Double {
        if case .distance(let metres) = step.goal { metres } else { seconds * (step.kph ?? walkKph) / 3.6 }
    }

    private static func blocks(_ steps: [RunPlan.Step], format: RunFormat, isTreadmill: Bool) -> [Block] {
        var blocks: [Block] = []
        var index = 0
        while index < steps.count {
            // All steps of the first time through; the rest of the block is the same again
            let first = steps[index...].prefix { $0.rep?.n == 1 }
            let shown = first.isEmpty ? steps[index...index] : first
            let times = first.first?.rep?.of
            blocks.append(
                Block(
                    id: index, times: times.map { "\($0) ×" },
                    lines: zip(shown.indices, shown).map { line($1, id: $0, format: format, isTreadmill: isTreadmill) }))
            index += shown.count * (times ?? 1)
        }
        return blocks
    }

    private static func line(_ step: RunPlan.Step, id: Int, format: RunFormat, isTreadmill: Bool) -> Line {
        let speed = step.kph.map { "\(format.speed($0)) \(format.speedUnit)" }
        return Line(
            id: id, goal: format.goal(step), name: RunText.kind(step, format.words),
            speed: isTreadmill ? speed.map { step.isLimit == true ? format.words("speed.limit", $0) : $0 } : nil,
            effort: step.effort)
    }
}
