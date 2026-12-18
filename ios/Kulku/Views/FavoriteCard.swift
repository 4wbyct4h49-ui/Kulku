import SwiftUI
import UIKit

/// The heart of the app: one favourite bus, when to leave, and whether you'll make it.
struct FavoriteCard: View {
    @Environment(TransitStore.self) private var transit
    @Environment(FavoritesStore.self) private var favorites
    @Environment(LocationManager.self) private var location
    @Environment(WalkPlanner.self) private var walk

    let favorite: Favorite
    let onSelectVehicle: (String) -> Void
    let onSelectStop: (String) -> Void

    @State private var visits: [StopVisit] = []
    @State private var loaded = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            let now = transit.now
            let plans = makePlans(now: now)
            let primary = plans.first { $0.pace != .missed && $0.untilDeparture > -30 }
            let missed = plans.first.flatMap { $0.pace == .missed ? $0 : nil }
            let next = primary.flatMap { p in plans.first { $0.visit.expected > p.visit.expected } }

            VStack(alignment: .leading, spacing: 14) {
                titleRow
                if let primary {
                    mainRow(primary)
                    detailRow(primary, next: next, missed: missed)
                } else {
                    Text(loaded ? "Ei lähtöjä seuraavan tunnin aikana." : "Haetaan lähtöjä…")
                        .font(.system(size: 14))
                        .foregroundStyle(Theme.muted)
                }
            }
            .padding(16)
            .glassCard(tint: primary?.pace?.color ?? transit.color(for: favorite.line))
            .contentShape(Rectangle())
            .onTapGesture { open(primary) }
            .onChange(of: primary?.leaveAt) { _, _ in
                if let primary { Notifier.schedule(for: favorite, plan: primary, now: now) }
            }
        }
        .contextMenu { menu }
        .task(id: favorite.id) { await poll() }
    }

    // MARK: Rows

    private var titleRow: some View {
        HStack(spacing: 12) {
            LineBadge(line: favorite.line, color: transit.uiColor(for: favorite.line), size: 34)
            VStack(alignment: .leading, spacing: 2) {
                if let label = favorite.label, !label.isEmpty {
                    Text(label.uppercased())
                        .font(.system(size: 11, weight: .bold, design: .rounded))
                        .tracking(1.2)
                        .foregroundStyle(Theme.accent)
                }
                Text(favorite.stopName)
                    .font(.system(size: 16, weight: .semibold, design: .rounded))
                    .lineLimit(1)
                if let h = favorite.headsign, !h.isEmpty {
                    Text("→ \(h)").font(.system(size: 13)).foregroundStyle(Theme.muted).lineLimit(1)
                }
            }
            Spacer()
            if favorite.notify {
                Image(systemName: "bell.fill").font(.system(size: 13)).foregroundStyle(Theme.accent)
            }
        }
    }

    private func mainRow(_ p: TripPlan) -> some View {
        let color = p.pace?.color ?? Theme.accent
        let bigValue: String
        let bigUnit: String
        let caption: String
        switch p.pace {
        case .relaxed?:
            bigValue = "\(Fmt.minutes(p.untilLeave))"; bigUnit = "min"
            caption = "Lähde klo \(Fmt.clock(p.leaveAt))"
        case .leaveNow?:
            bigValue = "NYT"; bigUnit = ""
            caption = "Lähde nyt kotoa"
        case .atStop?:
            bigValue = "\(Fmt.minutes(p.untilDeparture))"; bigUnit = "min"
            caption = "Bussi tulee pysäkille"
        case .brisk?, .run?, .missed?:
            bigValue = "\(Fmt.minutes(p.untilDeparture))"; bigUnit = "min"
            caption = "Bussi lähtee"
        case nil:
            bigValue = "\(Fmt.minutes(p.untilDeparture))"; bigUnit = "min"
            caption = "Bussi lähtee"
        }
        let window: TimeInterval = 15 * 60
        let remaining = p.pace == .relaxed ? p.untilLeave : p.untilDeparture
        return HStack(spacing: 16) {
            CountdownRing(progress: remaining / window, color: color, lineWidth: 7) {
                VStack(spacing: -2) {
                    Text(bigValue)
                        .font(Theme.number(bigValue.count > 2 ? 22 : 28, .heavy))
                        .foregroundStyle(.white)
                        .contentTransition(.numericText())
                    if !bigUnit.isEmpty {
                        Text(bigUnit).font(.system(size: 11, weight: .semibold)).foregroundStyle(Theme.muted)
                    }
                }
            }
            .frame(width: 78, height: 78)

            VStack(alignment: .leading, spacing: 6) {
                Text(caption)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(Theme.muted)
                if let pace = p.pace {
                    HStack(spacing: 8) {
                        Image(systemName: pace.symbol).font(.system(size: 18, weight: .bold))
                        Text(pace.title).font(.system(size: 22, weight: .bold, design: .rounded))
                    }
                    .foregroundStyle(pace.color)
                    .shadow(color: pace.color.opacity(0.6), radius: 8)
                } else {
                    Text("Sijainti ei käytössä")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Theme.muted)
                }
            }
            Spacer(minLength: 0)
        }
    }

    private func detailRow(_ p: TripPlan, next: TripPlan?, missed: TripPlan?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Label(Fmt.clock(p.visit.expected), systemImage: "bus.fill")
                    .font(.system(size: 13, weight: .semibold, design: .rounded))
                DelayPill(seconds: p.visit.delay)
                if let w = p.walk {
                    Label("\(Fmt.duration(w.seconds)) · \(Fmt.distance(w.meters))", systemImage: "figure.walk")
                        .font(.system(size: 13, weight: .medium, design: .rounded))
                        .foregroundStyle(Theme.muted)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                if let next {
                    Text("Seuraava \(Fmt.clock(next.visit.expected))")
                }
                if let missed {
                    Text("· \(Fmt.clock(missed.visit.expected)) menee ohi")
                }
                if p.visit.vehicleRef != nil, p.visit.monitored {
                    Spacer(minLength: 0)
                    Label("Näytä kartalla", systemImage: "scope")
                        .foregroundStyle(Theme.accent)
                }
            }
            .font(.system(size: 12, weight: .medium))
            .foregroundStyle(Theme.muted)
        }
    }

    @ViewBuilder
    private var menu: some View {
        Button {
            var f = favorite
            f.notify.toggle()
            if f.notify { Notifier.requestAuthorization() } else { Notifier.cancel(f.id) }
            favorites.update(f)
        } label: {
            Label(favorite.notify ? "Poista lähtömuistutus" : "Muistuta kun pitää lähteä",
                  systemImage: favorite.notify ? "bell.slash" : "bell")
        }
        Button { onSelectStop(favorite.stopCode) } label: {
            Label("Näytä pysäkki", systemImage: "mappin.and.ellipse")
        }
        Button(role: .destructive) { favorites.remove(favorite.id) } label: {
            Label("Poista suosikeista", systemImage: "trash")
        }
    }

    // MARK: Logic

    private func makePlans(now: Date) -> [TripPlan] {
        let stop = transit.stops[favorite.stopCode]
        let w = stop.flatMap { walk.walk(to: $0, from: location.location) }
        return visits
            .filter { $0.matches(favorite) && $0.expected.timeIntervalSince(now) > -60 }
            .prefix(4)
            .map { TripPlan.make($0, walk: w, bufferMinutes: favorite.bufferMinutes, now: now) }
    }

    private func poll() async {
        while !Task.isCancelled {
            visits = await transit.departures(for: favorite.stopCode, maxAge: 10)
            loaded = true
            try? await Task.sleep(for: .seconds(15))
        }
    }

    private func open(_ p: TripPlan?) {
        if let ref = p?.visit.vehicleRef, transit.vehicles[ref]?.coordinate != nil {
            onSelectVehicle(ref)
        } else {
            onSelectStop(favorite.stopCode)
        }
    }
}

// MARK: - Nearby stops

struct NearbyStops: View {
    @Environment(TransitStore.self) private var transit
    @Environment(LocationManager.self) private var location
    let onSelectStop: (String) -> Void

    var body: some View {
        let stops = transit.nearestStops(to: location.location, limit: 4)
        VStack(spacing: 10) {
            if stops.isEmpty {
                Text("Ladataan pysäkkejä…").font(.system(size: 13)).foregroundStyle(Theme.muted)
            }
            ForEach(stops) { stop in
                NearbyStopRow(stop: stop).onTapGesture { onSelectStop(stop.code) }
            }
        }
    }
}

struct NearbyStopRow: View {
    @Environment(TransitStore.self) private var transit
    @Environment(LocationManager.self) private var location
    @Environment(WalkPlanner.self) private var walk
    let stop: Stop
    @State private var visits: [StopVisit] = []

    var body: some View {
        let w = walk.walk(to: stop, from: location.location)
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(stop.name).font(.system(size: 15, weight: .semibold, design: .rounded))
                    if let w {
                        Text("\(Fmt.duration(w.seconds)) kävelyä · \(Fmt.distance(w.meters))")
                            .font(.system(size: 12)).foregroundStyle(Theme.muted)
                    }
                }
                Spacer()
                Image(systemName: "chevron.right").font(.system(size: 12)).foregroundStyle(Theme.muted)
            }
            TimelineView(.periodic(from: .now, by: 15)) { _ in
                let now = transit.now
                let upcoming = visits.filter { $0.expected > now }.prefix(4)
                ScrollView(.horizontal) {
                    HStack(spacing: 8) {
                        ForEach(Array(upcoming)) { v in
                            HStack(spacing: 6) {
                                LineBadge(line: v.line, color: transit.uiColor(for: v.line), size: 22)
                                Text(Fmt.duration(v.expected.timeIntervalSince(now)))
                                    .font(.system(size: 13, weight: .semibold, design: .rounded))
                                    .foregroundStyle(v.delay >= 120 ? Theme.hot : .white)
                            }
                            .padding(.trailing, 8)
                            .padding(3)
                            .background(Capsule().fill(Color.white.opacity(0.06)))
                        }
                        if upcoming.isEmpty {
                            Text("Ei lähtöjä lähiaikoina").font(.system(size: 12)).foregroundStyle(Theme.muted)
                        }
                    }
                }
                .scrollIndicators(.hidden)
            }
        }
        .padding(14)
        .glassCard(radius: 18)
        .contentShape(Rectangle())
        .task(id: stop.code) {
            while !Task.isCancelled {
                visits = await transit.departures(for: stop.code, maxAge: 20)
                try? await Task.sleep(for: .seconds(25))
            }
        }
    }
}
