import SwiftUI
import TreadmillRun

struct ControlsView: View {
    let recorder: Recorder
    let state: RunState
    let text: RunText
    let showRun: () -> Void
    @State private var asksToFinish = false
    @State private var lastSkip = Date.distantPast
    @Environment(\.words) private var words

    var body: some View {
        Page(title: text.title) {
            Button(words(text.isPaused ? "resume" : "pause")) {
                recorder.add(text.isPaused ? .resume : .pause)
                if text.isPaused { showRun() }
            }
            .buttonStyle(WideButton(isMain: true))
            if state.next != nil {
                Button(words("nextStep")) {
                    // A second tap would skip another step, and there is no way back
                    guard Date.now.timeIntervalSince(lastSkip) > 1 else { return }
                    lastSkip = .now
                    recorder.add(.nextStep)
                    showRun()
                }
            }
            Button(words("finish")) { asksToFinish = true }
            if let planned = text.planned {
                Button(words("backTo", planned)) {
                    recorder.add(.backToPlanned)
                    showRun()
                }
            }
        }
        .buttonStyle(WideButton())
        .fullScreenCover(isPresented: $asksToFinish) { FinishView(recorder: recorder) }
    }
}
