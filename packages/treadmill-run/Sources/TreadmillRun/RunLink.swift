import Foundation

public enum LinkKey {
    public static let metadata = "run.plansays.treadmill" // JSON text in the workout's metadata
}

// Ties a workout in Apple Health to the planned run, with the steps really run
public struct RunLink: Versioned, Equatable, Sendable {
    public static let currentVersion = 1

    public let version: Int
    public let plannedId: String
    public let unit: DistanceUnit
    public let steps: [FinishedStep]
    public let isComplete: Bool
    public let extra: FinishedStep?

    // `time` is when the run ended
    public init(_ log: RunRecordLog, at time: Date) {
        let run = log.finishedSteps(at: time)
        version = Self.currentVersion
        plannedId = log.plan.plannedId
        unit = log.plan.unit
        steps = run.steps.map(\.rounded)
        isComplete = run.isComplete
        extra = run.extra?.rounded
    }

    // The same limits as the engine's checkTreadmillResult
    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        version = try values.decode(Int.self, forKey: .version)
        plannedId = try values.decode(String.self, forKey: .plannedId)
        unit = try values.decode(DistanceUnit.self, forKey: .unit)
        steps = try values.decode([FinishedStep].self, forKey: .steps)
        isComplete = try values.decode(Bool.self, forKey: .isComplete)
        extra = try values.decodeIfPresent(FinishedStep.self, forKey: .extra)
        guard (1...100).contains(plannedId.utf16.count) else {
            throw DecodingError.dataCorruptedError(
                forKey: .plannedId, in: values, debugDescription: "not the id of a planned run")
        }
        guard steps.count <= 200 else {
            throw DecodingError.dataCorruptedError(forKey: .steps, in: values, debugDescription: "too many steps")
        }
    }

    public init(text: String) throws {
        self = try RunJSON.decode(RunLink.self, from: Data(text.utf8))
    }

    public func text() throws -> String {
        String(decoding: try RunJSON.encode(self), as: UTF8.self)
    }
}

extension FinishedStep {
    // To milliseconds and millimetres, so that the text stays short
    fileprivate var rounded: FinishedStep {
        FinishedStep(
            durationS: (durationS * 1000).rounded() / 1000, distanceM: (distanceM * 1000).rounded() / 1000)
    }
}
