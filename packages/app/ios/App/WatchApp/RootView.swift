import SwiftUI

struct RootView: View {
    let recorder: Recorder
    @Environment(\.words) private var words

    var body: some View {
        switch recorder.phase {
        case .idle: Text(verbatim: "Plan Says Run")
        case .running:
            if recorder.state?.phase == .planDone, let text { PlanDoneView(recorder: recorder, text: text) } else {
                RunView(recorder: recorder)
            }
        case .saving: SavingView(recorder: recorder)
        case .askEffort: EffortView { effort in Task { await recorder.rate(effort) } }
        case .rescue: if let text { RescueView(recorder: recorder, text: text) }
        }
    }

    private var text: RunText? {
        guard let state = recorder.state, let plan = recorder.plan else { return nil }
        return RunText(state, plan: plan, heartRate: nil, words: words)
    }
}
