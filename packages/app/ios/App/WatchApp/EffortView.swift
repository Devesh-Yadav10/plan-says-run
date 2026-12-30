import SwiftUI

// The run is saved already, so this can be skipped
struct EffortView: View {
    let rate: (Int?) -> Void
    @State private var effort = 5.0
    @FocusState private var hasCrown: Bool
    @ScaledMetric(relativeTo: .body) private var scale = 1.0
    @Environment(\.words) private var words

    var body: some View {
        GeometryReader { screen in
            let sizes = Sizes(screen, scale: scale)
            VStack(spacing: 4) {
                Text(words("effort.ask"))
                    .font(.system(.body, weight: .semibold))
                    .lineLimit(1) // a second line would push the buttons off a small watch
                    .minimumScaleFactor(0.5)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, sizes.space(0.045))
                Spacer(minLength: 0)
                SpeedNumber(speed: "\(Int(effort.rounded()))", sizes: sizes, share: 0.34)
                    .frame(maxWidth: .infinity, minHeight: 44)
                    .contentShape(.rect)
                    .focusable()
                    .focused($hasCrown)
                    .digitalCrownRotation(
                        $effort, from: 1, through: 10, by: 1, sensitivity: .low, isContinuous: false,
                        isHapticFeedbackEnabled: true)
                    .accessibilityElement()
                    .accessibilityLabel(words("effort.ask"))
                    .accessibilityValue("\(Int(effort.rounded())) \(words("effort.of"))")
                    .accessibilityAdjustableAction { direction in
                        effort = min(10, max(1, effort.rounded() + (direction == .increment ? 1 : -1)))
                    }
                Text(words("effort.of")).font(.body).foregroundStyle(Look.secondary).accessibilityHidden(true)
                Spacer(minLength: 0)
                HStack(spacing: 6) {
                    Button(words("skip")) { rate(nil) }
                    Button(words("save")) { rate(Int(effort.rounded())) }.buttonStyle(WideButton(isMain: true))
                }
                .buttonStyle(WideButton())
                .padding(.horizontal, sizes.space(0.045))
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .dynamicTypeSize(...DynamicTypeSize.xxLarge) // there is no room to scroll, as the crown sets the effort
        .onAppear { hasCrown = true }
    }
}
