import SwiftUI
import UIKit

// MARK: - Glass card

struct GlassCard: ViewModifier {
    var tint: Color = .white
    var radius: CGFloat = 24

    func body(content: Content) -> some View {
        content
            .background {
                RoundedRectangle(cornerRadius: radius, style: .continuous)
                    .fill(
                        LinearGradient(colors: [tint.opacity(0.13), Color.white.opacity(0.035)],
                                       startPoint: .topLeading, endPoint: .bottomTrailing)
                    )
                    .overlay {
                        RoundedRectangle(cornerRadius: radius, style: .continuous)
                            .strokeBorder(
                                LinearGradient(colors: [Color.white.opacity(0.28), Color.white.opacity(0.04), tint.opacity(0.22)],
                                               startPoint: .topLeading, endPoint: .bottomTrailing),
                                lineWidth: 1)
                    }
                    .shadow(color: .black.opacity(0.35), radius: 18, y: 10)
            }
    }
}

extension View {
    func glassCard(tint: Color = .white, radius: CGFloat = 24) -> some View {
        modifier(GlassCard(tint: tint, radius: radius))
    }
}

// MARK: - Line badge (glossy, raised)

struct LineBadge: View {
    let line: String
    let color: UIColor
    var size: CGFloat = 34

    var body: some View {
        let base = Color(uiColor: color)
        let top = Color(uiColor: color.adjusted(brightness: 1.15))
        let bottom = Color(uiColor: color.adjusted(brightness: 0.62))
        Text(line)
            .font(.system(size: size * 0.46, weight: .heavy, design: .rounded))
            .lineLimit(1)
            .minimumScaleFactor(0.6)
            .foregroundStyle(color.isLight ? Color.black.opacity(0.85) : Color.white)
            .padding(.horizontal, size * 0.22)
            .frame(minWidth: size * 1.25, minHeight: size)
            .background {
                RoundedRectangle(cornerRadius: size * 0.32, style: .continuous)
                    .fill(LinearGradient(colors: [top, base, bottom], startPoint: .top, endPoint: .bottom))
                    .overlay(alignment: .top) {
                        RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
                            .fill(LinearGradient(colors: [.white.opacity(0.55), .white.opacity(0.0)],
                                                 startPoint: .top, endPoint: .bottom))
                            .frame(height: size * 0.45)
                            .padding(.horizontal, 2)
                            .padding(.top, 1.5)
                    }
                    .overlay {
                        RoundedRectangle(cornerRadius: size * 0.32, style: .continuous)
                            .strokeBorder(.white.opacity(0.35), lineWidth: 0.8)
                    }
                    .shadow(color: base.opacity(0.55), radius: size * 0.25, y: size * 0.08)
                    .shadow(color: .black.opacity(0.5), radius: 2, y: 2)
            }
    }
}

// MARK: - Delay pill

struct DelayPill: View {
    let seconds: Int
    var short = false

    var body: some View {
        let c = Fmt.delayColor(seconds)
        HStack(spacing: 4) {
            Circle().fill(c).frame(width: 6, height: 6).shadow(color: c, radius: 3)
            Text(short ? Fmt.delayShort(seconds) : Fmt.delay(seconds))
                .font(.system(size: 12, weight: .semibold, design: .rounded))
        }
        .foregroundStyle(c)
        .padding(.horizontal, 9)
        .padding(.vertical, 5)
        .background(Capsule().fill(c.opacity(0.14)))
        .overlay(Capsule().strokeBorder(c.opacity(0.3), lineWidth: 0.7))
    }
}

// MARK: - Live indicator

struct LiveDot: View {
    var color: Color = Theme.good
    @State private var pulse = false

    var body: some View {
        ZStack {
            Circle().fill(color.opacity(0.35))
                .frame(width: 14, height: 14)
                .scaleEffect(pulse ? 1.0 : 0.4)
                .opacity(pulse ? 0 : 1)
            Circle().fill(color).frame(width: 7, height: 7)
                .shadow(color: color, radius: 4)
        }
        .onAppear {
            withAnimation(.easeOut(duration: 1.6).repeatForever(autoreverses: false)) { pulse = true }
        }
    }
}

// MARK: - Countdown ring

struct CountdownRing<Center: View>: View {
    let progress: Double      // 0...1, portion of time left
    let color: Color
    var lineWidth: CGFloat = 7
    @ViewBuilder let center: () -> Center

    var body: some View {
        ZStack {
            Circle().stroke(Color.white.opacity(0.08), lineWidth: lineWidth)
            Circle()
                .trim(from: 0, to: max(0.02, min(1, progress)))
                .stroke(
                    AngularGradient(colors: [color.opacity(0.35), color], center: .center,
                                    startAngle: .degrees(0), endAngle: .degrees(360 * max(0.02, min(1, progress)))),
                    style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(-90))
                .shadow(color: color.opacity(0.7), radius: 6)
                .animation(.easeInOut(duration: 0.6), value: progress)
            center()
        }
    }
}

// MARK: - Small helpers

struct Triangle: Shape {
    func path(in rect: CGRect) -> Path {
        var p = Path()
        p.move(to: CGPoint(x: rect.midX, y: rect.minY))
        p.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY))
        p.addQuadCurve(to: CGPoint(x: rect.minX, y: rect.maxY), control: CGPoint(x: rect.midX, y: rect.maxY - rect.height * 0.35))
        p.closeSubpath()
        return p
    }
}

struct CircleIconButton: View {
    let systemName: String
    var tint: Color = .white
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(tint)
                .frame(width: 34, height: 34)
                .background(Circle().fill(Color.white.opacity(0.1)))
                .overlay(Circle().strokeBorder(Color.white.opacity(0.15), lineWidth: 0.8))
        }
        .buttonStyle(.plain)
    }
}

struct SectionTitle: View {
    let text: String
    var body: some View {
        Text(text.uppercased())
            .font(.system(size: 12, weight: .bold, design: .rounded))
            .tracking(1.4)
            .foregroundStyle(Theme.muted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.top, 6)
    }
}
