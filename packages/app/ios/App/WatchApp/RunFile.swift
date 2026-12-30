import Foundation
import TreadmillRun
import os

// What a crash must not lose
struct StoredRun: Codable, Equatable {
    var log: RunRecordLog
    var seen: [UUID] = [] // commands of the phone that were answered
    var writtenUntil: Date // how far Health has the distance
    var aliveUntil: Date // the last time the app counted, whether Health took the distance or not
    var endedAt: Date? // set once the run is over and being saved

    init(log: RunRecordLog) {
        self.log = log
        writtenUntil = log.start
        aliveUntil = log.start
    }
}

struct RunFile {
    private static let logger = Logger(subsystem: "run.plansays.app.watchkitapp", category: "file")
    let url: URL

    static let standard = RunFile(url: .documentsDirectory.appending(path: "run.json"))

    var unreadable: URL { url.appendingPathExtension("unreadable") }

    func read() throws -> StoredRun? {
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        return try JSONDecoder().decode(StoredRun.self, from: Data(contentsOf: url))
    }

    func write(_ run: StoredRun) throws {
        try JSONEncoder().encode(run).write(to: url, options: .atomic)
        leaveOutOfBackup(url)
    }

    // Kept, as the next run writes over the file
    func setAside() throws {
        try? FileManager.default.removeItem(at: unreadable) // there is none, except after an earlier time
        try FileManager.default.moveItem(at: url, to: unreadable)
        leaveOutOfBackup(unreadable)
    }

    // Health data. Every atomic write makes a new file, without the mark. A run goes on without it
    private func leaveOutOfBackup(_ url: URL) {
        var file = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        do { try file.setResourceValues(values) } catch {
            Self.logger.error("file not left out of the backup: \(error, privacy: .public)")
        }
    }

    func delete() throws { try delete(url) }

    func deleteUnreadable() throws { try delete(unreadable) }

    private func delete(_ url: URL) throws {
        guard FileManager.default.fileExists(atPath: url.path) else { return }
        try FileManager.default.removeItem(at: url)
    }
}
