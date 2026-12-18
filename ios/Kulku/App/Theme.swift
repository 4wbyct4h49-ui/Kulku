import SwiftUI
import UIKit

enum Theme {
    static let accent = Color(red: 0.36, green: 0.86, blue: 1.0)
    static let good = Color(red: 0.32, green: 0.92, blue: 0.58)
    static let warn = Color(red: 1.0, green: 0.80, blue: 0.28)
    static let hot = Color(red: 1.0, green: 0.52, blue: 0.24)
    static let bad = Color(red: 1.0, green: 0.30, blue: 0.40)
    static let muted = Color.white.opacity(0.55)
    static let hairline = Color.white.opacity(0.10)

    /// Rounded system font used for all large numbers.
    static func number(_ size: CGFloat, _ weight: Font.Weight = .bold) -> Font {
        .system(size: size, weight: weight, design: .rounded).monospacedDigit()
    }
}

extension UIColor {
    convenience init(hex: String) {
        let s = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        var v: UInt64 = 0
        Scanner(string: s).scanHexInt64(&v)
        if s.count == 6 {
            self.init(red: CGFloat((v >> 16) & 0xFF) / 255,
                      green: CGFloat((v >> 8) & 0xFF) / 255,
                      blue: CGFloat(v & 0xFF) / 255,
                      alpha: 1)
        } else {
            self.init(red: 0.36, green: 0.86, blue: 1.0, alpha: 1)
        }
    }

    /// The same hue, lifted so it glows on a dark map.
    var vivid: UIColor {
        var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard getHue(&h, saturation: &s, brightness: &b, alpha: &a) else { return self }
        return UIColor(hue: h, saturation: min(1, s * 1.05), brightness: max(b, 0.88), alpha: a)
    }

    func adjusted(brightness factor: CGFloat) -> UIColor {
        var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard getHue(&h, saturation: &s, brightness: &b, alpha: &a) else { return self }
        return UIColor(hue: h, saturation: s, brightness: min(1, max(0, b * factor)), alpha: a)
    }

    var isLight: Bool {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        getRed(&r, green: &g, blue: &b, alpha: &a)
        return (0.299 * r + 0.587 * g + 0.114 * b) > 0.62
    }
}

extension Color {
    init(hex: String) { self.init(uiColor: UIColor(hex: hex)) }
}
