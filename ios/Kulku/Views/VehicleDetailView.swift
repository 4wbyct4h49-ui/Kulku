import SwiftUI
import UIKit

struct VehicleDetailView: View {
    @Environment(TransitStore.self) private var transit
    @Environment(FavoritesStore.self) private var favorites
    @Environment(LocationManager.self) private var location
    @Environment(WalkPlanner.self) private var walk

    let vehicleID: String
    @Binding var follow: Bool
    let onSelectStop: (String) -> Void
    let onClose: () -> Void

    var body: some View {
        ScrollView {
            if let v = transit.vehicles[vehicleID] {
                content(v)
            } else {
                gone
            }
        }
        .scrollIndicators(.hidden)
    }

    private func content(_ v: Vehicle) -> some View {
        let color = transit.uiColor(for: v.line)
        return VStack(alignment: .leading, spacing: 16) {
            // Header
            HStack(alignment: .top, spacing: 12) {
                LineBadge(line: v.line, color: color, size: 44)
                VStack(alignment: .leading, spacing: 3) {
                    Text(v.destination)
                        .font(.system(size: 22, weight: .bold, design: .rounded))
                        .lineLimit(2)
                    if let o = v.origin {
                        Text("Lähtöpaikka \(o)").font(.system(size: 13)).foregroundStyle(Theme.muted)
                    }
                }
                Spacer()
                CircleIconButton(systemName: "xmark", action: onClose)
            }

            // 3D model
            Bus3DView(line: v.line, destination: v.destination, color: color)
                .frame(height: 170)
                .frame(maxWidth: .infinity)
                .background {
                    RadialGradient(colors: [Color(uiColor: color).opacity(0.28), .clear],
                                   center: .center, startRadius: 10, endRadius: 190)
                }
                .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))

            // Key stats
            HStack(spacing: 10) {
                stat(title: "Aikataulu", value: Fmt.delay(v.delay), color: Fmt.delayColor(v.delay))
                stat(title: "Nopeus", value: speedText(v), color: .white)
                stat(title: "Tila", value: stateText(v), color: v.inCongestion ? Theme.warn : .white)
            }

            followButton

            if let plan = favoritePlan(v) {
                favoriteBanner(plan)
            }

            // Upcoming stops
            SectionTitle(text: "Seuraavat pysäkit")
            timeline(v)
        }
        .padding(.horizontal, 18)
        .padding(.top, 18)
        .padding(.bottom, 40)
    }

    private var gone: some View {
        VStack(spacing: 14) {
            Image(systemName: "bus.doubledecker")
                .font(.system(size: 34))
                .foregroundStyle(Theme.muted)
            Text("Bussi ei ole enää linjalla")
                .font(.system(size: 17, weight: .semibold, design: .rounded))
            Button("Sulje", action: onClose)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 40)
    }

    private func stat(title: String, value: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title.uppercased())
                .font(.system(size: 10, weight: .bold, design: .rounded))
                .tracking(1)
                .foregroundStyle(Theme.muted)
            Text(value)
                .font(.system(size: 15, weight: .bold, design: .rounded))
                .foregroundStyle(color)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .glassCard(radius: 16)
    }

    private var followButton: some View {
        Button {
            follow.toggle()
            if follow { Task { await transit.refreshVehicles() } }
        } label: {
            HStack(spacing: 8) {
                Image(systemName: follow ? "scope" : "location.viewfinder")
                Text(follow ? "Kamera seuraa bussia" : "Seuraa bussia kameralla")
                Spacer()
                Image(systemName: follow ? "checkmark.circle.fill" : "circle")
            }
            .font(.system(size: 14, weight: .semibold, design: .rounded))
            .foregroundStyle(follow ? Theme.accent : .white)
            .padding(14)
            .glassCard(tint: follow ? Theme.accent : .white, radius: 16)
        }
        .buttonStyle(.plain)
    }

    private func speedText(_ v: Vehicle) -> String {
        if v.atStop { return "Pysäkillä" }
        guard let s = transit.speeds[v.id] else { return "–" }
        return "\(Int(s.rounded())) km/h"
    }

    private func stateText(_ v: Vehicle) -> String {
        if !v.monitored { return "Ei seurannassa" }
        if v.inCongestion { return "Ruuhkaa" }
        return v.atStop ? "Pysäkillä" : "Ajossa"
    }

    // MARK: Favourite on this route

    private struct FavPlan {
        let favorite: Favorite
        let call: OnwardCall
        let leaveAt: Date?
        let pace: Pace?
    }

    /// If this bus will stop at one of your favourite stops, tell when to leave for it.
    private func favoritePlan(_ v: Vehicle) -> FavPlan? {
        for call in v.onward {
            if let fav = favorites.items.first(where: {
                $0.stopCode == call.stopCode && $0.line.caseInsensitiveCompare(v.line) == .orderedSame
            }) {
                let now = transit.now
                guard let stop = transit.stops[call.stopCode] else { return nil }
                let w = walk.walk(to: stop, from: location.location)
                guard let w else { return FavPlan(favorite: fav, call: call, leaveAt: nil, pace: nil) }
                let leaveAt = call.expected.addingTimeInterval(-w.seconds - Double(fav.bufferMinutes * 60))
                let until = call.expected.timeIntervalSince(now)
                let pace: Pace
                if w.meters < 45 { pace = .atStop }
                else if leaveAt.timeIntervalSince(now) > 60 { pace = .relaxed }
                else if until >= w.seconds { pace = .leaveNow }
                else if until >= w.meters / WalkPlanner.briskSpeed { pace = .brisk }
                else if until >= w.meters / WalkPlanner.runSpeed { pace = .run }
                else { pace = .missed }
                return FavPlan(favorite: fav, call: call, leaveAt: leaveAt, pace: pace)
            }
        }
        return nil
    }

    private func favoriteBanner(_ p: FavPlan) -> some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            let now = transit.now
            let color = p.pace?.color ?? Theme.accent
            HStack(spacing: 14) {
                Image(systemName: p.pace?.symbol ?? "star.fill")
                    .font(.system(size: 24, weight: .bold))
                    .foregroundStyle(color)
                    .frame(width: 44, height: 44)
                    .background(Circle().fill(color.opacity(0.15)))
                VStack(alignment: .leading, spacing: 3) {
                    Text("Pysäkillä \(p.favorite.stopName) klo \(Fmt.clock(p.call.expected))")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.muted)
                    if let pace = p.pace, let leaveAt = p.leaveAt {
                        Text(pace == .relaxed ? "Lähde \(Fmt.duration(leaveAt.timeIntervalSince(now))) päästä" : pace.title)
                            .font(.system(size: 18, weight: .bold, design: .rounded))
                            .foregroundStyle(color)
                    } else {
                        Text("Saapuu \(Fmt.duration(p.call.expected.timeIntervalSince(now))) päästä")
                            .font(.system(size: 18, weight: .bold, design: .rounded))
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(14)
            .glassCard(tint: color, radius: 18)
        }
    }

    // MARK: Stop timeline

    private func timeline(_ v: Vehicle) -> some View {
        let color = Color(uiColor: transit.uiColor(for: v.line))
        let calls = Array(v.onward.prefix(14))
        let favStops = favorites.stopCodes
        return VStack(alignment: .leading, spacing: 0) {
            // Where the bus is now
            HStack(spacing: 14) {
                ZStack {
                    Circle().fill(color).frame(width: 16, height: 16).shadow(color: color, radius: 6)
                    Circle().fill(.white).frame(width: 6, height: 6)
                }
                .frame(width: 22)
                VStack(alignment: .leading, spacing: 2) {
                    Text(v.atStop ? "Pysäkillä nyt" : "Matkalla")
                        .font(.system(size: 12, weight: .bold, design: .rounded))
                        .foregroundStyle(color)
                    if let name = v.nextStopName {
                        Text(v.atStop ? name : "Seuraavaksi \(name)")
                            .font(.system(size: 15, weight: .semibold))
                    }
                }
                Spacer()
                if let t = v.nextExpected {
                    Text(Fmt.clock(t)).font(Theme.number(15, .semibold))
                }
            }
            .padding(.bottom, 10)

            ForEach(calls) { call in
                let isFav = favStops.contains(call.stopCode)
                HStack(spacing: 14) {
                    ZStack {
                        Rectangle()
                            .fill(LinearGradient(colors: [color.opacity(0.8), color.opacity(0.25)], startPoint: .top, endPoint: .bottom))
                            .frame(width: 3)
                        Circle()
                            .strokeBorder(isFav ? Theme.accent : color, lineWidth: isFav ? 3 : 2)
                            .background(Circle().fill(Color.black))
                            .frame(width: isFav ? 14 : 10, height: isFav ? 14 : 10)
                    }
                    .frame(width: 22, height: 40)

                    Button { onSelectStop(call.stopCode) } label: {
                        HStack {
                            if isFav {
                                Image(systemName: "star.fill").font(.system(size: 11)).foregroundStyle(Theme.accent)
                            }
                            Text(call.stopName)
                                .font(.system(size: 14, weight: isFav ? .semibold : .regular))
                                .foregroundStyle(.white)
                                .lineLimit(1)
                            Spacer()
                            if abs(call.delay) >= 60 {
                                Text(Fmt.delayShort(call.delay))
                                    .font(.system(size: 11, weight: .semibold, design: .rounded))
                                    .foregroundStyle(Fmt.delayColor(call.delay))
                            }
                            Text(Fmt.clock(call.expected))
                                .font(Theme.number(14, .medium))
                                .foregroundStyle(Theme.muted)
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}
