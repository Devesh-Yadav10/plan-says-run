import Foundation
import TreadmillRun
import WatchConnectivity
import os

// The way to the phone, so that tests can use a fake
@MainActor
protocol PhoneChannel: AnyObject {
    var onPress: ((Data) -> Void)? { get set }
    // Also succeeds when the phone is out of reach. Only something that was sent proves a connection
    func open() async throws
    func send(_ data: Data) async throws
}

// Sends the run to the phone and hands its presses to the recorder, which never waits for it
@MainActor
final class PhoneLink {
    private static let openEveryS = 30.0
    // The system takes 100 KB in 10 seconds, and then nothing
    private static let mostBytes = 95_000
    private static let bytesWithinS = 10.0
    private static let messagesWithin = 10
    private static let endTimes = 3
    private static let logger = Logger(subsystem: "run.plansays.app.watchkitapp", category: "phone")

    private let recorder: Recorder
    private let channel: any PhoneChannel
    private let leave: (Data) -> Void
    private let now: () -> Date
    private let repeatEveryS: Double
    private let endWaitS: Double
    private var run: UUID?
    private var openedAt = Date.distantPast
    private var arrivedAt = Date.distantPast // the last message that did
    private var isFailing = false
    private var recent: [(at: Date, bytes: Int)] = []

    // leave: keeps the end of a run for a phone that is out of reach
    init(
        recorder: Recorder, channel: any PhoneChannel, leave: @escaping (Data) -> Void,
        now: @escaping () -> Date = { .now }, repeatEveryS: Double = 1, endWaitS: Double = 1
    ) {
        self.recorder = recorder
        self.channel = channel
        self.leave = leave
        self.now = now
        self.repeatEveryS = repeatEveryS
        self.endWaitS = endWaitS
        recorder.onLive = { [weak self] in self?.tell($0) }
        recorder.onEnd = { [weak self] in await self?.tellTheEnd($0) }
        channel.onPress = { [weak self] in self?.take($0) }
    }

    private func take(_ data: Data) {
        do { recorder.carryOut(try RunJSON.decode(Command.self, from: data)) } catch {
            Self.logger.error("press not readable: \(error, privacy: .public)")
        }
    }

    private func tell(_ message: LiveMessage) {
        guard let data = encoded(message) else { return }
        openIfNeeded(for: message.runId)
        if hasRoom(for: data.count) { Task { await send(data) } }
    }

    private func encoded(_ message: some Encodable) -> Data? {
        do { return try RunJSON.encode(message) } catch {
            Self.logger.error("message not written: \(error, privacy: .public)")
            return nil
        }
    }

    // Nothing can be sent once the session is over, so the run waits for the first one, but not for long
    private func tellTheEnd(_ message: LiveMessage) async {
        if let end = RunEnd(message).flatMap(encoded) { leave(end) }
        guard let data = encoded(message) else { return }
        let (isOut, out) = AsyncStream.makeStream(of: Void.self)
        Task {
            await send(data)
            out.finish()
            for _ in 1..<Self.endTimes {
                try? await Task.sleep(for: .seconds(repeatEveryS))
                await send(data)
            }
        }
        Task {
            try? await Task.sleep(for: .seconds(endWaitS))
            out.finish()
        }
        for await _ in isOut {}
    }

    // Nothing says that the phone is gone, except messages that fail or never come back
    private func openIfNeeded(for run: UUID) {
        let time = now()
        let isNewRun = run != self.run
        self.run = run
        let isSilent = isFailing || time.timeIntervalSince(arrivedAt) >= Self.openEveryS
        guard isNewRun || (isSilent && time.timeIntervalSince(openedAt) >= Self.openEveryS) else { return }
        openedAt = time
        Task {
            do { try await channel.open() } catch {
                Self.logger.error("phone not asked: \(error, privacy: .public)")
            }
        }
    }

    // An answer to a press is an extra message. It must leave room for one every second
    private func hasRoom(for bytes: Int) -> Bool {
        let time = now()
        let isExtra = recent.last.map { time.timeIntervalSince($0.at) < 0.9 } ?? false
        recent.removeAll { abs(time.timeIntervalSince($0.at)) >= Self.bytesWithinS }
        let used = recent.reduce(0) { $0 + $1.bytes }
        guard used + bytes * (isExtra ? Self.messagesWithin + 1 : 1) <= Self.mostBytes else { return false }
        recent.append((time, bytes))
        return true
    }

    private func send(_ data: Data) async {
        let time = now()
        do {
            try await channel.send(data)
            if isFailing { Self.logger.info("the phone is there again") }
            isFailing = false
            arrivedAt = max(arrivedAt, time)
        } catch {
            if !isFailing { Self.logger.info("the phone is out of reach: \(error, privacy: .public)") }
            isFailing = true
        }
    }
}

#if targetEnvironment(simulator)
// Simulators can't mirror a workout session, but a paired one gets messages. RunReceiver hands over the presses
final class SimulatorChannel: PhoneChannel {
    struct OutOfReach: Error {}

    var onPress: ((Data) -> Void)?

    func open() async throws {}

    func send(_ data: Data) async throws {
        guard WCSession.default.isReachable else { throw OutOfReach() }
        WCSession.default.sendMessageData(data, replyHandler: nil)
    }
}
#endif
