import SwiftUI

// The fills of the effort scale and the dark theme, as in tokens.css of the phone app
enum Look {
    private static let fills = [0x7F94A3, 0x6DBB9A, 0xE0B84E, 0xEC8350, 0xDA5550].map(colour)
    static let onFill = colour(0x150703)
    static let quiet = colour(0x29292E)
    static let secondary = colour(0xA5A5AE)
    static let dimmed = colour(0xC9C9CF)

    static func fill(_ effort: Int) -> Color { fills[min(max(effort, 1), fills.count) - 1] }

    private static func colour(_ hex: Int) -> Color {
        Color(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

// Sizes are a share of the screen's width, so that every watch shows the same picture. Text also follows
// the runner's text size, and the smaller lines never get smaller than 14 points
struct Sizes {
    let width: Double
    let height: Double
    let scale: Double
    let clock: Double // the middle of the system's clock, from the top

    // For a view that still has its safe area. It ends about 26 points below the middle of the clock
    init(_ screen: GeometryProxy, scale: Double) {
        let insets = screen.safeAreaInsets
        width = screen.size.width + insets.leading + insets.trailing
        height = screen.size.height + insets.top + insets.bottom
        clock = max(14, insets.top - 26)
        self.scale = scale
    }

    func text(_ share: Double) -> Double { max(14, width * share) * scale }
    func space(_ share: Double) -> Double { width * share }
}

struct WideButton: ButtonStyle {
    var isMain = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(.body, weight: .semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.45)
            .padding(.horizontal, 5)
            .frame(maxWidth: .infinity, minHeight: 44)
            .background(isMain ? .white : Look.quiet, in: .capsule)
            .foregroundStyle(isMain ? Color(white: 0.08) : .white)
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

extension EnvironmentValues {
    @Entry var words = Words(language: nil)
}

// A page with the title on the line of the clock, that scrolls when the text is too large for it
struct Page<Content: View>: View {
    let title: String
    @ViewBuilder let content: Content
    @ScaledMetric(relativeTo: .body) private var scale = 1.0

    var body: some View {
        GeometryReader { screen in
            let sizes = Sizes(screen, scale: scale)
            VStack(spacing: 0) {
                StepTitle(title: title, sizes: sizes)
                    .padding(.horizontal, sizes.space(0.09))
                    .padding(.bottom, sizes.space(0.04))
                    .accessibilityHidden(title.isEmpty)
                ScrollView {
                    VStack(spacing: 6) { content }
                        .padding(.horizontal, sizes.space(0.045))
                        .padding(.bottom, sizes.space(0.09))
                }
                .scrollBounceBehavior(.basedOnSize)
            }
            .ignoresSafeArea()
        }
    }
}
