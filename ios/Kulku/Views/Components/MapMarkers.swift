import SwiftUI
import UIKit

/// A floating, glossy orb for one bus. The cone shows its travel direction.
struct BusMarker: View {
    let line: String
    let color: UIColor
    let heading: Double?          // relative to the map's rotation
    var selected = false
    var dimmed = false
    var late = false

    @State private var pulse = false

    var body: some View {
        let size: CGFloat = selected ? 44 : 30
        let base = Color(uiColor: color)
        let light = Color(uiColor: color.adjusted(brightness: 1.25))
        let dark = Color(uiColor: color.adjusted(brightness: 0.45))

        ZStack {
            // Ground shadow: makes the marker hover above the 3D map.
            Ellipse()
                .fill(RadialGradient(colors: [Color.black.opacity(0.55), Color.black.opacity(0)],
                                     center: .center, startRadius: 0, endRadius: size * 0.5))
                .frame(width: size * 1.1, height: size * 0.34)
                .offset(y: size * 0.62)

            if selected {
                Circle()
                    .stroke(base.opacity(0.7), lineWidth: 2)
                    .frame(width: size * 1.9, height: size * 1.9)
                    .scaleEffect(pulse ? 1.0 : 0.55)
                    .opacity(pulse ? 0 : 0.9)
                    .onAppear {
                        withAnimation(.easeOut(duration: 1.8).repeatForever(autoreverses: false)) { pulse = true }
                    }
            }

            if let heading {
                Triangle()
                    .fill(LinearGradient(colors: [light, base], startPoint: .top, endPoint: .bottom))
                    .frame(width: size * 0.42, height: size * 0.32)
                    .shadow(color: base, radius: 4)
                    .offset(y: -size * 0.66)
                    .rotationEffect(.degrees(heading))
            }

            Circle()
                .fill(RadialGradient(colors: [light, base, dark],
                                     center: UnitPoint(x: 0.35, y: 0.28),
                                     startRadius: 1, endRadius: size * 0.75))
                .frame(width: size, height: size)
                .overlay(alignment: .top) {
                    Ellipse()
                        .fill(LinearGradient(colors: [.white.opacity(0.75), .white.opacity(0)],
                                             startPoint: .top, endPoint: .bottom))
                        .frame(width: size * 0.62, height: size * 0.34)
                        .offset(y: size * 0.07)
                }
                .overlay(Circle().strokeBorder(.white.opacity(0.55), lineWidth: selected ? 1.6 : 1))
                .shadow(color: base.opacity(selected ? 0.95 : 0.65), radius: selected ? 14 : 6)

            Text(line)
                .font(.system(size: size * (line.count > 2 ? 0.34 : 0.42), weight: .heavy, design: .rounded))
                .minimumScaleFactor(0.5)
                .lineLimit(1)
                .foregroundStyle(color.isLight ? Color.black.opacity(0.85) : .white)
                .shadow(color: .black.opacity(color.isLight ? 0 : 0.4), radius: 1, y: 1)
                .frame(width: size * 0.9)

            if late {
                Circle()
                    .fill(Theme.bad)
                    .frame(width: 9, height: 9)
                    .overlay(Circle().strokeBorder(.black.opacity(0.6), lineWidth: 1))
                    .offset(x: size * 0.38, y: -size * 0.38)
            }
        }
        .frame(width: size * 2, height: size * 2)
        .opacity(dimmed ? 0.35 : 1)
        .animation(.spring(response: 0.4, dampingFraction: 0.7), value: selected)
    }
}

/// A glowing pillar for a stop, like a beacon standing on the map.
struct StopBeacon: View {
    let name: String
    var highlighted = false

    var body: some View {
        let c = highlighted ? Theme.accent : Color.white
        VStack(spacing: 0) {
            HStack(spacing: 5) {
                Image(systemName: "bus.fill").font(.system(size: 10, weight: .bold))
                Text(name).font(.system(size: 11, weight: .semibold, design: .rounded)).lineLimit(1)
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 8)
            .padding(.vertical, 5)
            .background(Capsule().fill(.ultraThinMaterial))
            .overlay(Capsule().strokeBorder(c.opacity(0.6), lineWidth: 1))
            .shadow(color: c.opacity(0.5), radius: 8)

            LinearGradient(colors: [c, c.opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(width: 2, height: 22)
                .shadow(color: c, radius: 3)
            Ellipse()
                .fill(c.opacity(0.6))
                .frame(width: 12, height: 4)
                .blur(radius: 1.5)
        }
    }
}
