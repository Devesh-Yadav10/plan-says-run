import Foundation

// What is sent carries a version. A new optional field keeps it; a change the other side can't read raises it
public protocol Versioned: Codable {
    static var currentVersion: Int { get }
}

// How watch, phone and TypeScript write what they exchange: times are milliseconds since 1970
public enum RunJSON {
    public struct UnknownVersion: Error, Equatable {
        public let version: Int
    }

    private struct Version: Decodable { let version: Int }

    static var encoder: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .millisecondsSince1970
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return encoder
    }

    public static func encode(_ value: some Encodable) throws -> Data {
        try encoder.encode(value)
    }

    public static func decode<T: Versioned>(_ type: T.Type, from data: Data) throws -> T {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .millisecondsSince1970
        let version = try decoder.decode(Version.self, from: data).version
        guard version == T.currentVersion else { throw UnknownVersion(version: version) }
        return try decoder.decode(type, from: data)
    }
}

// The whole run as the phone shows it, sent every second. A lost one needs no repeat
public struct LiveMessage: Versioned, Equatable, Sendable {
    public enum Ended: String, Codable, Sendable { case saved, discarded }

    public static let currentVersion = 1

    public let version: Int
    public let runId: UUID
    public let number: Int // rises with every message of a run
    public let sentAt: Date
    public let name: String
    public let unit: DistanceUnit
    public let steps: [RunPlan.Step]
    public let state: RunState
    public let heartRate: Double?
    public let answered: [UUID] // the last 10 commands, also those that came too late to be carried out
    public let ended: Ended?

    public init(_ log: RunRecordLog, number: Int, at time: Date, heartRate: Double?, seen: [UUID], ended: Ended?) {
        version = Self.currentVersion
        runId = log.id
        self.number = number
        sentAt = time
        name = log.plan.name
        unit = log.plan.unit
        steps = log.plan.steps
        state = log.state(at: time)
        self.heartRate = heartRate
        answered = Array(seen.suffix(10))
        self.ended = ended
    }
}

// All that the watch leaves for a phone that was out of reach: the system keeps it until the next run ends
public struct RunEnd: Versioned, Equatable, Sendable {
    public static let currentVersion = 1
    public static let contextKey = "lastOfRun"

    public let version: Int
    public let runId: UUID
    public let ended: LiveMessage.Ended

    // nil while the run goes on
    public init?(_ message: LiveMessage) {
        guard let ended = message.ended else { return nil }
        version = Self.currentVersion
        runId = message.runId
        self.ended = ended
    }

    // Version 1.4.0 left the whole message. nil when there is nothing to take out
    public static func shortened(_ left: Data) throws -> Data? {
        let short = try RunJSON.encode(RunJSON.decode(RunEnd.self, from: left))
        return short == left ? nil : short
    }
}

// Numbers the messages of a run, and remembers when it sent the latest ones: a press on an older one comes too
// late. A number is the milliseconds since the run started, so it also rises after the app was started again
public struct SentMessages: Sendable {
    private static let recentS = 3.0

    private var last = 0
    private var recent: [Int: Date] = [:]

    public init() {}

    public mutating func next(at time: Date, since start: Date) -> Int {
        last = max(last + 1, Int((time.timeIntervalSince(start) * 1000).rounded()))
        recent = recent.filter { Self.isRecent($0.value, at: time) }
        recent[last] = time
        return last
    }

    func isRecent(_ number: Int, at time: Date) -> Bool {
        recent[number].map { Self.isRecent($0, at: time) } ?? false
    }

    // Both ways, as a clock can be set back
    private static func isRecent(_ sent: Date, at time: Date) -> Bool {
        abs(time.timeIntervalSince(sent)) <= recentS
    }
}

// A button pressed on the phone, for the message and the step the runner saw
public struct Command: Versioned, Equatable, Sendable {
    public enum Kind: String, Codable, Sendable { case faster, slower, backToPlanned, pause, resume, nextStep }

    public static let currentVersion = 1

    public let version: Int
    public let id: UUID
    public let runId: UUID
    public let number: Int // of the message
    public let stepIndex: Int
    public let kind: Kind

    public init(id: UUID, runId: UUID, number: Int, stepIndex: Int, kind: Kind) {
        version = Self.currentVersion
        self.id = id
        self.runId = runId
        self.number = number
        self.stepIndex = stepIndex
        self.kind = kind
    }
}

extension RunRecordLog {
    // Whether the command changed the run. Every command for this run is added to `seen`, which has to be
    // stored beside the log: the phone waits for that answer, and a repeated one is known by it
    public mutating func carryOut(
        _ command: Command, at time: Date, sent: SentMessages, seen: inout [UUID]
    ) -> Bool {
        guard command.runId == id, !seen.contains(command.id) else { return false }
        seen.append(command.id)
        guard sent.isRecent(command.number, at: time) else { return false }
        // The moment `add` will use, so that both look at the same step
        let now = state(at: max(time, entries.last?.at ?? start))
        let isForThisStep = command.stepIndex == now.stepIndex
        switch command.kind {
        case .pause: return add(.pause, at: time)
        case .resume: return add(.resume, at: time)
        case .nextStep: return isForThisStep && add(.nextStep, at: time)
        case .faster: return isForThisStep && add(.speed(kph: plan.unit.stepped(now.kph, by: 1)), at: time)
        case .slower: return isForThisStep && add(.speed(kph: plan.unit.stepped(now.kph, by: -1)), at: time)
        case .backToPlanned: return isForThisStep && add(.backToPlanned, at: time)
        }
    }
}
