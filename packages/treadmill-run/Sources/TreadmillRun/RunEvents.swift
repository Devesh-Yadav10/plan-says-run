import Foundation

public enum RunEvent: Codable, Equatable, Sendable {
    case speed(kph: Double), backToPlanned, pause, resume, nextStep, keepRunning
}

// A run as what the runner did and when. Everything else is worked out from it. Stored at every
// event with a plain JSONEncoder, which keeps the times exact
public struct RunRecordLog: Codable, Equatable, Sendable {
    public struct Entry: Codable, Equatable, Sendable {
        public let event: RunEvent
        public let at: Date
    }

    public let id: UUID
    public let plan: RunPlan
    public let start: Date
    public let walkKph: Double // the speed walking starts with
    public private(set) var entries: [Entry] = []

    public init(id: UUID, plan: RunPlan, start: Date, walkKph: Double) {
        precondition(!plan.steps.isEmpty, "a run needs a step")
        self.id = id
        self.plan = plan
        self.start = start
        self.walkKph = plan.unit.onGrid(walkKph)
    }

    // Ignores what makes no sense at that moment, and then says false. An event never comes before
    // the one stored last
    @discardableResult
    public mutating func add(_ event: RunEvent, at time: Date) -> Bool {
        let at = max(time, entries.last?.at ?? start)
        let now = state(at: at)
        let isOnTheMove = now.phase == .running || now.phase == .extra
        var stored = event
        switch event {
        case .speed(let kph):
            guard now.phase != .planDone, kph.isFinite else { return false }
            let speed = plan.unit.onGrid(kph)
            if speed == now.kph { return false }
            stored = .speed(kph: speed)
        case .backToPlanned:
            guard now.phase != .planDone, let planned = now.plannedKph, planned != now.kph else { return false }
        case .pause:
            guard isOnTheMove else { return false }
        case .resume:
            guard now.phase == .paused else { return false }
        case .nextStep:
            guard now.planDoneAt == nil else { return false }
        case .keepRunning:
            guard now.phase == .planDone else { return false }
        }
        entries.append(Entry(event: stored, at: at))
        return true
    }
}
