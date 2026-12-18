import SwiftUI

enum Fmt {
    private static let clockFormatter: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "fi_FI")
        f.timeZone = TimeZone(identifier: "Europe/Helsinki")
        f.dateFormat = "HH.mm"
        return f
    }()

    static func clock(_ date: Date) -> String { clockFormatter.string(from: date) }

    /// "4 min", "<1 min", "1 h 12 min"
    static func duration(_ seconds: TimeInterval) -> String {
        let s = max(0, seconds)
        if s < 60 { return "<1 min" }
        let m = Int((s / 60).rounded(.down))
        if m < 60 { return "\(m) min" }
        return "\(m / 60) h \(m % 60) min"
    }

    /// Whole minutes for big numbers (never negative).
    static func minutes(_ seconds: TimeInterval) -> Int { max(0, Int((seconds / 60).rounded(.down))) }

    static func distance(_ meters: Double) -> String {
        if meters < 1000 { return "\(Int((meters / 10).rounded()) * 10) m" }
        let km = meters / 1000
        return String(format: "%.1f km", km).replacingOccurrences(of: ".", with: ",")
    }

    static func delay(_ seconds: Int) -> String {
        if abs(seconds) < 60 { return "Ajoissa" }
        let m = abs(seconds) / 60
        return seconds > 0 ? "\(m) min myöhässä" : "\(m) min etuajassa"
    }

    static func delayShort(_ seconds: Int) -> String {
        if abs(seconds) < 60 { return "±0" }
        let m = abs(seconds) / 60
        return seconds > 0 ? "+\(m) min" : "−\(m) min"
    }

    static func delayColor(_ seconds: Int) -> Color {
        if seconds >= 300 { return Theme.bad }
        if seconds >= 120 { return Theme.hot }
        if seconds <= -60 { return Theme.warn }
        return Theme.good
    }
}
