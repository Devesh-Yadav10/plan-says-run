import SwiftUI
import TreadmillRun

// The plan is over. The distance stands still until the runner chooses
struct PlanDoneView: View {
    let recorder: Recorder
    let text: RunText
    @Environment(\.words) private var words

    var body: some View {
        Page(title: words("planDone")) {
            Totals(text: text)
            Button(words("finish")) { Task { try? await recorder.finish() } }
                .buttonStyle(WideButton(isMain: true))
            Button(words("keepRunning")) { recorder.add(.keepRunning) }
        }
        .buttonStyle(WideButton())
    }
}

struct Totals: View {
    let text: RunText

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(text.total).font(.system(.largeTitle, weight: .heavy)).lineLimit(1).minimumScaleFactor(0.5)
            Text(text.time).font(.system(.body, weight: .semibold)).foregroundStyle(Look.secondary)
        }
        .monospacedDigit()
        .padding(.horizontal, 6)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

// Before the end of the plan, or while running on after it
struct FinishView: View {
    let recorder: Recorder
    @State var asksToDiscard = false
    @Environment(\.words) private var words
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        if asksToDiscard {
            DiscardView(recorder: recorder) { asksToDiscard = false }
        } else {
            Page(title: "") {
                Question(text: words("finish.ask"))
                Button(words("save")) { Task { try? await recorder.finish() } }
                    .buttonStyle(WideButton(isMain: true))
                Button(words("goOn")) { dismiss() }
                Button(words("discard")) { asksToDiscard = true }
            }
            .buttonStyle(WideButton())
        }
    }
}

struct DiscardView: View {
    let recorder: Recorder
    let keep: () -> Void
    @Environment(\.words) private var words

    var body: some View {
        Page(title: "") {
            Question(text: words("discard.ask"))
            Button(words("keep"), action: keep).buttonStyle(WideButton(isMain: true))
            Button(words("discard")) { Task { await recorder.discard() } }
        }
        .buttonStyle(WideButton())
    }
}

struct Question: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(.body, weight: .semibold))
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 6)
            .padding(.bottom, 2)
    }
}

// While Health takes the run, or when it refused
struct SavingView: View {
    let recorder: Recorder
    @State private var asksToDiscard = false
    @Environment(\.words) private var words

    var body: some View {
        if !recorder.didFailToSave {
            ProgressView(words("saving"))
        } else if asksToDiscard {
            DiscardView(recorder: recorder) { asksToDiscard = false }
        } else {
            Page(title: "") {
                Question(text: words("save.failed"))
                Button(words("tryAgain")) { Task { try? await recorder.finish() } }
                    .buttonStyle(WideButton(isMain: true))
                Button(words("discard")) { asksToDiscard = true }
            }
            .buttonStyle(WideButton())
        }
    }
}

// A run from before a crash or an empty battery, which can't go on
struct RescueView: View {
    let recorder: Recorder
    let text: RunText
    @State private var asksToDiscard = false
    @Environment(\.words) private var words

    var body: some View {
        if asksToDiscard {
            DiscardView(recorder: recorder) { asksToDiscard = false }
        } else {
            Page(title: words("rescue")) {
                Totals(text: text)
                if recorder.didFailToSave { Question(text: words("save.failed")) }
                Button(words(recorder.didFailToSave ? "tryAgain" : "save")) { Task { try? await recorder.saveRescued() } }
                    .buttonStyle(WideButton(isMain: true))
                Button(words("discard")) { asksToDiscard = true }
            }
            .buttonStyle(WideButton())
        }
    }
}
