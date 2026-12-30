import SwiftUI
import WidgetKit

// The logo on the watch face. A tap opens the watch app on its start page
@main
struct Complication: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "open", provider: Unchanging()) { _ in
            ComplicationView()
                .widgetURL(URL(string: "plansaysrun://start"))
                .containerBackground(.clear, for: .widget)
                // Also while the watch is locked, as it shows nothing private
                .unredacted()
        }
        .configurationDisplayName(ComplicationView.name)
        .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryInline, .accessoryRectangular])
    }
}

struct ComplicationView: View {
    static let name = "Plan Says Run"

    @Environment(\.widgetFamily) private var family

    var body: some View {
        switch family {
        case .accessoryInline:
            Label { Text(verbatim: Self.name) } icon: { Image("Logo") }
        case .accessoryRectangular:
            HStack(spacing: 6) {
                logo.frame(maxWidth: 36)
                Text(verbatim: Self.name).font(.headline).minimumScaleFactor(0.7)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        default:
            ZStack {
                AccessoryWidgetBackground()
                logo.padding(7)
            }
            .clipShape(.circle)
            .accessibilityElement()
            .accessibilityLabel(Text(verbatim: Self.name))
        }
    }

    private var logo: some View {
        Image(decorative: "Logo").resizable().scaledToFit().widgetAccentable()
    }
}

struct Unchanging: TimelineProvider {
    struct Entry: TimelineEntry { let date = Date.now }

    func placeholder(in context: Context) -> Entry { Entry() }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) { completion(Entry()) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        completion(Timeline(entries: [Entry()], policy: .never))
    }
}
