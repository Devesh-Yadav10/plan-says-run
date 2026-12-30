import SwiftUI
import TreadmillRun

// One run with its steps. It can be started on any day, as a run is sometimes done early or again
struct RunDetailView: View {
    let id: String
    let store: RunStore
    let start: (RunPlan) async throws -> Void
    @Environment(\.words) private var words

    var body: some View {
        ScrollView {
            // The phone can take the run away while this page is open
            if let run = store.run(id) {
                let isTreadmill = store.choice(for: run) == .treadmill
                VStack(spacing: 6) {
                    RunCard(run: run, store: store, start: start)
                    ForEach(StartText(run.treadmill, words: words, isTreadmill: isTreadmill).blocks) {
                        StepBlock(block: $0)
                    }
                }
                .navigationTitle(StartText.day(run.treadmill.date, words))
                .navigationBarTitleDisplayMode(.inline)
            } else {
                Question(text: words("start.gone"))
            }
        }
    }
}

private struct StepBlock: View {
    let block: StartText.Block

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let times = block.times { Text(times).font(.system(.body, weight: .bold)) }
            ForEach(block.lines) { line in
                HStack(alignment: .top, spacing: 7) {
                    Capsule().fill(Look.fill(line.effort)).frame(width: 4)
                    VStack(alignment: .leading, spacing: 0) {
                        Text("\(line.goal) \(line.name)").font(.system(.body, weight: .semibold))
                        if let speed = line.speed {
                            Text(speed).font(.system(.footnote, weight: .semibold)).foregroundStyle(Look.secondary)
                        }
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .combine)
            }
        }
        .monospacedDigit()
        .padding(.horizontal, 6)
        .padding(.top, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
