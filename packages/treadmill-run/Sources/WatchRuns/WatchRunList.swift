import Foundation
import TreadmillRun

// What the phone tells our watch app: the runs of the next days, each for the treadmill and for outdoors
public struct WatchRunList: Decodable, Sendable {
    public enum Choice: String, Codable, Sendable { case treadmill, outdoor }

    public struct Run: Decodable, Sendable, Identifiable {
        private enum CodingKeys: String, CodingKey { case planId, choice, isInWorkoutApp, treadmill = "run", outdoor }

        // Of the outdoor workout, in Apple's Workout app too
        public let planId: UUID
        public let choice: Choice
        public let isInWorkoutApp: Bool? // nil from a phone that doesn't say
        public let treadmill: RunPlan
        public let outdoor: WatchWorkoutInput

        public var id: String { treadmill.plannedId }
    }

    public struct UnknownVersion: Error { public let version: Int }

    private enum CodingKeys: String, CodingKey { case version, sentAt, language, runs }
    // An empty list stays in version 1, so that an older watch app can always be emptied
    public static let version = 1
    // The one key of the application context, with the list as JSON
    public static let contextKey = "runs"

    public let sentAt: Date
    public let language: String? // of the phone app
    public let runs: [Run]

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        let version = try values.decode(Int.self, forKey: .version)
        guard version == Self.version else { throw UnknownVersion(version: version) }
        sentAt = Date(timeIntervalSince1970: try values.decode(Double.self, forKey: .sentAt) / 1000)
        language = try values.decodeIfPresent(String.self, forKey: .language)
        runs = try values.decode([Run].self, forKey: .runs)
    }

    public init(_ data: Data) throws { self = try JSONDecoder().decode(Self.self, from: data) }

    // The list as the watch reads it, from the runs of the web app (NativeWatchRun). ids: by session.
    // inWorkoutApp: the ids that Apple's Workout app has too
    public static func data(
        _ runs: [[String: Any]], ids: [String: UUID], inWorkoutApp: Set<UUID> = [], language: String?, at time: Date
    ) throws -> Data {
        let withIds = try runs.map { run in
            guard let session = run["sessionId"] as? String, let id = ids[session] else {
                throw WatchMappingError.invalid("a watch run needs a session and an id")
            }
            return run.merging(["planId": id.uuidString, "isInWorkoutApp": inWorkoutApp.contains(id)]) { $1 }
        }
        var list: [String: Any] = [
            "version": version, "sentAt": (time.timeIntervalSince1970 * 1000).rounded(), "runs": withIds,
        ]
        list["language"] = language
        // JSONSerialization raises an exception Swift can't catch
        guard JSONSerialization.isValidJSONObject(list) else {
            throw WatchMappingError.invalid("the watch runs are not JSON")
        }
        let data = try JSONSerialization.data(withJSONObject: list)
        // Refused here, where the app can say so, and not on the watch
        do {
            let runs = try Self(data).runs
            for run in runs { _ = try makeCustomWorkout(run.outdoor) }
            guard Set(runs.map(\.id)).count == runs.count,
                runs.allSatisfy({ $0.treadmill.sessionId == $0.outdoor.sessionId })
            else { throw WatchMappingError.invalid("the watch runs are mixed up") }
        } catch let error as DecodingError {
            throw WatchMappingError.invalid("malformed watch run: \(error)")
        }
        return data
    }
}
