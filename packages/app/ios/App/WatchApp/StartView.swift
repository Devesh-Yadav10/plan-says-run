import SwiftUI
import TreadmillRun
import WatchRuns
import os

// Today's run, ready to start, and the runs of the next days
struct StartView: View {
    let store: RunStore
    let start: (RunPlan) async throws -> Void
    @State private var path: [String] = []
    @Environment(\.words) private var words

    var body: some View {
        NavigationStack(path: $path) {
            // The day can change while the app stays open
            TimelineView(.everyMinute) { timeline in
                Page(title: words("today")) { content(at: timeline.date) }
                    .onChange(of: timeline.date, initial: true) { store.deleteOld() }
            }
            .navigationDestination(for: String.self) { RunDetailView(id: $0, store: store, start: start) }
        }
        // Only the complication opens a link: back to the start page
        .onOpenURL { _ in path = [] }
    }

    @ViewBuilder private func content(at time: Date) -> some View {
        switch store.page(at: time) {
        case .openPhone: Question(text: words("start.openPhone"))
        case .updateApp: Question(text: words("start.update"))
        case .empty: Question(text: words("start.empty"))
        case .runs(let next, let isDoneToday, let alsoToday, let later):
            if let next {
                RunCard(run: next, store: store, isLink: true, start: start)
            } else {
                Question(text: words(isDoneToday ? "start.done" : "start.none"))
            }
            rows(alsoToday, day: words("today"))
            if !later.isEmpty {
                Text(words("start.later"))
                    .font(.system(.footnote, weight: .semibold))
                    .foregroundStyle(Look.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 6)
                    .padding(.top, 10)
                    .accessibilityAddTraits(.isHeader)
                rows(later)
            }
        }
    }

    private func rows(_ runs: [RunStore.Run], day: String? = nil) -> some View {
        ForEach(runs) { RunRow(run: $0, day: day ?? StartText.day($0.treadmill.date, words), isDone: store.isDone($0)) }
    }
}

// What the run is, where to run it, and the button that starts it
struct RunCard: View {
    private enum Problem { case denied, notStarted, notOpened }
    private static let logger = Logger(subsystem: "run.plansays.app.watchkitapp", category: "start")

    let run: RunStore.Run
    let store: RunStore
    var isLink = false // to its steps
    let start: (RunPlan) async throws -> Void
    @State private var isStarting = false
    @State private var problem: Problem?
    @Environment(\.words) private var words

    var body: some View {
        let text = StartText(run.treadmill, words: words, isTreadmill: true)
        if isLink {
            NavigationLink(value: run.id) { RunTitle(text: text) }.buttonStyle(.plain)
        } else {
            RunTitle(text: text)
        }
        PlacePicker(choice: Binding { store.choice(for: run) } set: { store.choose($0, for: run) })
        Button(words("start")) { Task { await begin() } }
            .buttonStyle(WideButton(isMain: true))
            .disabled(isStarting)
            .alert(title, isPresented: Binding { problem != nil } set: { if !$0 { problem = nil } }) {
                Button(words("ok")) {}
            } message: {
                Text(message)
            }
    }

    private var title: String { words(problem == .notOpened ? "outdoor.failed" : "start.failed") }

    private var message: String {
        switch problem {
        case .denied: words("start.denied")
        case .notOpened: words(OutdoorStart.advice(run))
        case .notStarted, nil: words("start.retry")
        }
    }

    private func begin() async {
        guard !isStarting else { return }
        isStarting = true
        defer { isStarting = false }
        let choice = store.choice(for: run)
        do {
            switch choice {
            case .treadmill: try await start(run.treadmill)
            case .outdoor: try await OutdoorStart.open(run)
            }
        } catch is HealthAccess.Denied {
            problem = .denied
        } catch {
            Self.logger.error("not started: \(error, privacy: .public)")
            problem = choice == .outdoor ? .notOpened : .notStarted
        }
    }
}

struct RunTitle: View {
    let text: StartText

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            ViewThatFits(in: .horizontal) {
                Text(text.name).font(.system(.title3, weight: .heavy)).lineLimit(1)
                // Smaller, so that Start still shows on the smallest watch
                Text(text.name).font(.system(.headline, weight: .heavy)).fixedSize(horizontal: false, vertical: true)
            }
            if let size = text.size {
                Text(size).font(.system(.footnote, weight: .semibold)).foregroundStyle(Look.secondary).monospacedDigit()
            }
            RunBars(bars: text.bars)
        }
        .padding(.horizontal, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

// The effort over the run, as in the phone app: as wide as a step is long, as high as it is hard
struct RunBars: View {
    private static let height = 20.0

    let bars: [StartText.Bar]

    var body: some View {
        GeometryReader { space in
            // Many short steps would leave no room for gaps
            let gap = bars.count > 24 ? 0 : 1.5
            let total = bars.reduce(0) { $0 + $1.seconds }
            let width = space.size.width - gap * Double(bars.count - 1)
            HStack(alignment: .bottom, spacing: gap) {
                ForEach(Array(bars.enumerated()), id: \.offset) { _, bar in
                    RoundedRectangle(cornerRadius: 1.5)
                        .fill(Look.fill(bar.effort))
                        .frame(width: width * bar.seconds / total, height: Self.height * Double(bar.effort) / 5)
                }
            }
            .frame(height: Self.height, alignment: .bottom)
        }
        .frame(height: Self.height)
        .accessibilityHidden(true)
    }
}

struct PlacePicker: View {
    @Binding var choice: RunStore.Choice
    @Environment(\.words) private var words

    var body: some View {
        HStack(spacing: 0) {
            half(.treadmill, "treadmill")
            half(.outdoor, "outdoor")
        }
        .background(Look.quiet, in: .capsule)
    }

    private func half(_ value: RunStore.Choice, _ key: String) -> some View {
        let isChosen = choice == value
        return Button { choice = value } label: {
            Text(words(key))
                .font(.system(.footnote, weight: .semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .padding(.horizontal, 4)
                .frame(maxWidth: .infinity, minHeight: 38)
                .foregroundStyle(isChosen ? Color(white: 0.08) : .white)
                .background(isChosen ? .white : .clear, in: .capsule)
                .padding(3)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(isChosen ? .isSelected : [])
    }
}

struct RunRow: View {
    let run: RunStore.Run
    let day: String
    let isDone: Bool
    @Environment(\.words) private var words

    var body: some View {
        NavigationLink(value: run.id) {
            VStack(alignment: .leading, spacing: 1) {
                HStack(spacing: 4) {
                    Text(day)
                    if isDone {
                        Spacer(minLength: 0)
                        Image(systemName: "checkmark").accessibilityLabel(words("done"))
                    }
                }
                .font(.system(.footnote, weight: .semibold))
                .foregroundStyle(Look.secondary)
                Text(run.treadmill.name).font(.system(.body, weight: .semibold)).lineLimit(2).minimumScaleFactor(0.7)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 7)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .background(Look.quiet, in: .rect(cornerRadius: 14))
        }
        .buttonStyle(.plain)
    }
}
