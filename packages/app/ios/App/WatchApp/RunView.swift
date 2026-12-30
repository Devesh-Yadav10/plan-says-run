import SwiftUI
import TreadmillRun

// A run in progress: the speed first, the buttons one swipe away
struct RunView: View {
    private enum Tab { case run, controls }

    let recorder: Recorder
    @State private var tab = Tab.run
    @Environment(\.words) private var words
    @Environment(\.isLuminanceReduced) private var isDimmed

    var body: some View {
        if let state = recorder.state, let plan = recorder.plan {
            let text = RunText(
                state, plan: plan, heartRate: recorder.heartRate, words: words, isDimmed: isDimmed)
            TabView(selection: $tab) {
                RunFace(text: text, stepIndex: state.stepIndex, kph: state.kph, unit: plan.unit) {
                    recorder.add(.speed(kph: $0))
                }
                .tag(Tab.run)
                ControlsView(recorder: recorder, state: state, text: text) { tab = .run }
                    .tag(Tab.controls)
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            // What to set is what the runner looks for when the wrist comes up again
            .onChange(of: isDimmed) { if isDimmed { tab = .run } }
            .onChange(of: state.stepIndex) { tab = .run }
        }
    }
}

struct RunFace: View {
    let text: RunText
    let stepIndex: Int
    let kph: Double
    let unit: DistanceUnit
    var isChanging = false // for the samples
    let change: (Double) -> Void
    @ScaledMetric(relativeTo: .body) private var scale = 1.0
    @Environment(\.isLuminanceReduced) private var isDimmed

    var body: some View {
        GeometryReader { screen in
            let sizes = Sizes(screen, scale: scale)
            Group {
                if isDimmed {
                    DimmedFace(text: text, sizes: sizes)
                } else if let soon = text.soon {
                    StepWarning(title: text.title, soon: soon, effort: text.effort, sizes: sizes)
                } else {
                    face(sizes)
                }
            }
            .frame(width: sizes.width, height: sizes.height)
            .ignoresSafeArea()
        }
    }

    private func face(_ sizes: Sizes) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            StepTitle(title: text.title, sizes: sizes)
            SpeedSetter(
                text: text, sizes: sizes, stepIndex: stepIndex, kph: kph, unit: unit, startsChanging: isChanging, change: change)
            Text(text.unit).font(.system(size: sizes.text(0.082), weight: .semibold)).accessibilityHidden(true)
            Spacer(minLength: 0)
            // With large text the least important lines go first
            ViewThatFits(in: .vertical) {
                lines(sizes, hasFigures: true, hasNext: true)
                lines(sizes, hasFigures: false, hasNext: true)
                lines(sizes, hasFigures: false, hasNext: false)
            }
        }
        .lineLimit(1)
        .minimumScaleFactor(0.5)
        .monospacedDigit()
        .padding(.horizontal, sizes.space(0.09))
        .padding(.bottom, sizes.space(0.07))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .foregroundStyle(Look.onFill)
        .background(Look.fill(text.effort))
    }

    private var figures: some View {
        HStack(spacing: 0) {
            ForEach(Array(text.figures.enumerated()), id: \.offset) { index, figure in
                if index > 0 { Spacer(minLength: 6) }
                Text(figure).fixedSize()
            }
        }
    }

    private func lines(_ sizes: Sizes, hasFigures: Bool, hasNext: Bool) -> some View {
        VStack(alignment: .leading, spacing: sizes.space(0.012)) {
            if let left = text.left { LeftLine(left: left, sizes: sizes) }
            if hasNext, let next = text.next {
                Text(next).font(.system(size: sizes.text(0.082), weight: .semibold)).accessibilityHidden(true)
            }
            if hasFigures {
                // All in one size, the largest that fits
                ViewThatFits(in: .horizontal) {
                    ForEach([1, 0.93, 0.86, 0.79, 0.72, 0.65, 0.58, 0.51, 0.45], id: \.self) { share in
                        figures.font(.system(size: share * sizes.text(0.075), weight: .semibold))
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(text.spokenFigures)
            }
        }
    }
}

// On the line of the clock, which the system draws in the other corner
struct StepTitle: View {
    let title: String
    let sizes: Sizes

    var body: some View {
        Text(title)
            // The clock beside it doesn't follow the text size either
            .font(.system(size: min(sizes.text(0.082), sizes.space(0.1)), weight: .semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .frame(maxWidth: .infinity, alignment: .leading)
            .frame(height: 2 * sizes.clock)
            .padding(.bottom, 12 - sizes.clock) // the clock needs less room below it than above
            .padding(.trailing, sizes.space(0.3))
            .accessibilityAddTraits(.isHeader)
    }
}

struct LeftLine: View {
    let left: RunText.Left
    let sizes: Sizes

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: sizes.space(0.025)) {
            if !left.before.isEmpty { word(left.before) }
            Text(left.value).font(.system(size: sizes.text(0.15), weight: .bold)).tracking(-0.5)
            if !left.after.isEmpty { word(left.after) }
        }
        .accessibilityHidden(true) // read with the speed
    }

    private func word(_ text: String) -> some View {
        Text(text).font(.system(size: sizes.text(0.082), weight: .semibold))
    }
}

struct SpeedNumber: View {
    let speed: String
    let sizes: Sizes
    var share = 0.39

    var body: some View {
        // Not with the text size: it is as large as the screen allows already
        let size = sizes.space(share)
        // Closer together, except after the last digit, which would be cut
        (Text(speed.dropLast()).tracking(-0.04 * size) + Text(speed.suffix(1)))
            .font(.system(size: size, weight: .heavy))
            .monospacedDigit()
            .fixedSize()
            .frame(height: 0.8 * size)
            .padding(.bottom, speed.contains(",") ? 0.12 * size : 0) // a comma reaches below the line
    }
}

// The crown changes the speed only after a tap on it, so that a sleeve can't
struct SpeedSetter: View {
    private static let letsGoAfter = Duration.seconds(3)

    let text: RunText
    let sizes: Sizes
    let stepIndex: Int
    let kph: Double
    let unit: DistanceUnit
    let startsChanging: Bool
    let change: (Double) -> Void
    @State private var isChanging = false
    @State private var tenths = 0.0
    @FocusState private var hasCrown: Bool
    @Environment(\.words) private var words

    private var shownTenths: Double { unit.tenths(kph) }

    var body: some View {
        SpeedNumber(speed: text.speed, sizes: sizes)
            .padding(.horizontal, sizes.space(0.03))
            .frame(minHeight: 44)
            .background(Look.onFill.opacity(isChanging ? 0.16 : 0), in: .rect(cornerRadius: sizes.space(0.08)))
            .padding(.horizontal, sizes.space(-0.03))
            .padding(.vertical, sizes.space(0.02))
            .contentShape(.rect)
            .focusable(isChanging)
            .focused($hasCrown)
            .digitalCrownRotation(
                $tenths, from: unit.lowestTenths, through: unit.highestTenths, by: 1, sensitivity: .low,
                isContinuous: false, isHapticFeedbackEnabled: true)
            .onTapGesture { isChanging ? letGo() : take() }
            .onAppear { if startsChanging { take() } }
            .onChange(of: tenths) {
                if isChanging, tenths.rounded() != shownTenths { change(unit.kph(tenths: tenths.rounded())) }
            }
            // Another step has another speed
            .onChange(of: stepIndex) { letGo() }
            // A press on the phone
            .onChange(of: kph) { if isChanging, tenths.rounded() != shownTenths { tenths = shownTenths } }
            .task(id: isChanging ? tenths : nil) {
                guard isChanging, !startsChanging else { return }
                try? await Task.sleep(for: Self.letsGoAfter)
                if !Task.isCancelled { letGo() }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(text.spoken)
            .accessibilityHint(words("speed.hint"))
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: change(unit.stepped(kph, by: 1))
                case .decrement: change(unit.stepped(kph, by: -1))
                @unknown default: break
                }
            }
    }

    private func take() {
        tenths = shownTenths
        isChanging = true
        hasCrown = true
    }

    private func letGo() {
        isChanging = false
        hasCrown = false
    }
}

// Wrist down: only what is worth the battery
struct DimmedFace: View {
    let text: RunText
    let sizes: Sizes

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            StepTitle(title: text.title, sizes: sizes).foregroundStyle(Look.fill(text.effort))
            SpeedNumber(speed: text.speed, sizes: sizes).padding(.vertical, sizes.space(0.02))
            Text(text.unit).font(.system(size: sizes.text(0.082), weight: .semibold))
            Spacer(minLength: 0)
            if let left = text.left { LeftLine(left: left, sizes: sizes) }
            // Shown when it matters
            Text(text.soon == nil ? " " : text.next ?? " ").font(.system(size: sizes.text(0.082), weight: .semibold))
        }
        .lineLimit(1)
        .minimumScaleFactor(0.5)
        .monospacedDigit()
        .padding(.horizontal, sizes.space(0.09))
        .padding(.bottom, sizes.space(0.07))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .foregroundStyle(Look.dimmed)
        .background(.black)
    }
}
