import Foundation

public enum DistanceUnit: String, Codable, Sendable {
    case km, mi

    // One km/h or mph, in km/h
    var kph: Double { self == .mi ? 1.609344 : 1 }

    // Speeds are whole tenths of the unit, from 1 to 25 km/h
    public var lowestTenths: Double { (1 / kph * 10).rounded(.up) }
    public var highestTenths: Double { (25 / kph * 10).rounded(.down) }
    public func tenths(_ kph: Double) -> Double { (kph / self.kph * 10).rounded() }
    public func kph(tenths: Double) -> Double { min(highestTenths, max(lowestTenths, tenths)) / 10 * kph }

    // The nearest speed the runner can set
    public func onGrid(_ kph: Double) -> Double { self.kph(tenths: tenths(kph)) }

    public func stepped(_ kph: Double, by steps: Int) -> Double { self.kph(tenths: tenths(kph) + Double(steps)) }
}

// The engine's TreadmillRun (packages/engine/src/treadmill.ts) with the run's name as text
public struct RunPlan: Codable, Equatable, Sendable {
    public enum StepCode: String, Codable, Sendable { case warmup, run, walk, recover, cooldown }

    public enum Goal: Equatable, Sendable {
        case distance(metres: Double)
        case time(seconds: Double)
        case open
    }

    public struct Rep: Codable, Equatable, Sendable {
        public let n: Int
        public let of: Int

        public init(n: Int, of: Int) {
            self.n = n
            self.of = of
        }
    }

    public struct Step: Codable, Equatable, Sendable {
        public let step: StepCode
        public let goal: Goal
        public let goalUnit: DistanceUnit? // mi: the distance goal is a whole number of half miles
        public let kph: Double? // nil for walking, also in a walked warm-up or cool-down
        public let isLimit: Bool? // true or absent, as in the engine
        public let effort: Int
        public let rep: Rep?

        public init(
            step: StepCode, goal: Goal, goalUnit: DistanceUnit?, kph: Double?, isLimit: Bool?, effort: Int, rep: Rep?
        ) {
            self.step = step
            self.goal = goal
            self.goalUnit = goalUnit
            self.kph = kph
            self.isLimit = isLimit
            self.effort = effort
            self.rep = rep
        }

        // Other values would divide by zero or overflow
        fileprivate var isUsable: Bool {
            (1...5).contains(effort) && kph.map { $0 > 0 && $0 <= 100 } ?? true
                && rep.map { 1 <= $0.n && $0.n <= $0.of && $0.of <= 1000 } ?? true
        }

        // A changed speed stays for the later steps of the same kind. All walking is one kind
        func isSameKind(as other: Step) -> Bool {
            if kph == nil || other.kph == nil { return kph == nil && other.kph == nil }
            return step == other.step && kph == other.kph
        }
    }

    public let plannedId: String
    public let sessionId: String
    public let date: String // yyyy-MM-dd
    public let nameId: String
    public let name: String
    public let unit: DistanceUnit
    public let steps: [Step]

    public init(
        plannedId: String, sessionId: String, date: String, nameId: String, name: String, unit: DistanceUnit,
        steps: [Step]
    ) {
        self.plannedId = plannedId
        self.sessionId = sessionId
        self.date = date
        self.nameId = nameId
        self.name = name
        self.unit = unit
        self.steps = steps
    }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        plannedId = try values.decode(String.self, forKey: .plannedId)
        sessionId = try values.decode(String.self, forKey: .sessionId)
        date = try values.decode(String.self, forKey: .date)
        nameId = try values.decode(String.self, forKey: .nameId)
        name = try values.decode(String.self, forKey: .name)
        unit = try values.decode(DistanceUnit.self, forKey: .unit)
        steps = try values.decode([Step].self, forKey: .steps)
        if steps.isEmpty {
            throw DecodingError.dataCorruptedError(forKey: .steps, in: values, debugDescription: "a run needs a step")
        }
        guard steps.allSatisfy(\.isUsable) else {
            throw DecodingError.dataCorruptedError(forKey: .steps, in: values, debugDescription: "not a step for a run")
        }
    }
}

extension RunPlan.Goal: Codable {
    private enum CodingKeys: String, CodingKey { case type, metres, seconds }
    private enum Kind: String, Codable { case distance, time, open }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        func size(_ key: CodingKeys) throws -> Double {
            let size = try values.decode(Double.self, forKey: key)
            // The largest is 1000 km, or 11 days
            guard size > 0, size <= 1_000_000 else {
                throw DecodingError.dataCorruptedError(forKey: key, in: values, debugDescription: "not a goal for a run")
            }
            return size
        }
        switch try values.decode(Kind.self, forKey: .type) {
        case .distance: self = .distance(metres: try size(.metres))
        case .time: self = .time(seconds: try size(.seconds))
        case .open: self = .open
        }
    }

    public func encode(to encoder: Encoder) throws {
        var values = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .distance(let metres):
            try values.encode(Kind.distance, forKey: .type)
            try values.encode(metres, forKey: .metres)
        case .time(let seconds):
            try values.encode(Kind.time, forKey: .type)
            try values.encode(seconds, forKey: .seconds)
        case .open:
            try values.encode(Kind.open, forKey: .type)
        }
    }
}
