import Foundation

// The texts of Localizable.xcstrings in one language: the phone app's, or else the watch's
struct Words {
    let locale: Locale
    private let bundle: Bundle

    init(language: String?) {
        let wanted = language.map { [$0] } ?? Bundle.main.preferredLocalizations
        let found = Bundle.preferredLocalizations(from: Bundle.main.localizations, forPreferences: wanted).first ?? "en"
        locale = Locale(identifier: found)
        bundle = Bundle.main.path(forResource: found, ofType: "lproj").flatMap(Bundle.init(path:)) ?? .main
    }

    func callAsFunction(_ key: String, _ values: String...) -> String {
        let text = bundle.localizedString(forKey: key, value: nil, table: nil)
        return values.isEmpty ? text : String(format: text, arguments: values)
    }

    // Around the place of the value, which is shown larger than the words
    func around(_ key: String) -> (before: String, after: String) {
        let parts = self(key).components(separatedBy: "%@").map { $0.trimmingCharacters(in: .whitespaces) }
        return (parts.first ?? "", parts.count > 1 ? parts[1] : "")
    }

    func number(_ value: Double, decimals: Int) -> String {
        value.formatted(.number.precision(.fractionLength(decimals)).grouping(.never).locale(locale))
    }
}
