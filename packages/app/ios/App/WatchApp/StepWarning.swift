import SwiftUI
import TreadmillRun

// What the runner feels on the wrist
enum StepSignal: Equatable {
    case soon // another speed in ten seconds
    case change
    case planDone

    init?(from old: RunState, to new: RunState) {
        if new.planDoneAt != nil {
            if old.planDoneAt != nil { return nil }
            self = .planDone
        } else if new.stepIndex != old.stepIndex {
            self = .change
        } else if new.warnS != nil, old.warnS == nil, new.next != nil {
            self = .soon
        } else {
            return nil
        }
    }
}

// The last ten seconds of a step: the next speed takes over in its own colour
struct StepWarning: View {
    let title: String
    let soon: RunText.Soon
    let effort: Int
    let sizes: Sizes

    var body: some View {
        VStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                StepTitle(title: title, sizes: sizes)
                Text(soon.now).font(.system(size: sizes.text(0.1), weight: .bold))
                Spacer(minLength: 0)
            }
            .padding(.horizontal, sizes.space(0.09))
            .frame(height: 0.36 * sizes.height)
            .background(Look.fill(effort))
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .firstTextBaseline) {
                    Text(soon.title).font(.system(size: sizes.text(0.082), weight: .semibold))
                    Spacer(minLength: 4)
                    Text(soon.seconds)
                        .font(.system(size: sizes.text(0.15), weight: .heavy))
                        .contentTransition(.numericText(countsDown: true))
                        .layoutPriority(1)
                }
                Spacer(minLength: 0)
                SpeedNumber(speed: soon.speed, sizes: sizes)
                Text(soon.unit).font(.system(size: sizes.text(0.082), weight: .semibold))
            }
            .padding(.horizontal, sizes.space(0.09))
            .padding(.top, sizes.space(0.05))
            .padding(.bottom, sizes.space(0.08))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            .background(Look.fill(soon.effort))
        }
        .lineLimit(1)
        .minimumScaleFactor(0.5)
        .monospacedDigit()
        .foregroundStyle(Look.onFill)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(soon.spoken)
    }
}
