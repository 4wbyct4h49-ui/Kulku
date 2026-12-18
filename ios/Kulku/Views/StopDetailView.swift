import SwiftUI
import UIKit

struct StopDetailView: View {
    @Environment(TransitStore.self) private var transit
    @Environment(FavoritesStore.self) private var favorites
    @Environment(LocationManager.self) private var location
    @Environment(WalkPlanner.self) private var walk

    let stopCode: String
    let onSelectVehicle: (String) -> Void
    let onClose: () -> Void

    @State private var visits: [StopVisit] = []
    @State private var loaded = false

    var body: some View {
        let stop = transit.stops[stopCode]
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(stop?.name ?? "Pysäkki \(stopCode)")
                            .font(.system(size: 24, weight: .bold, design: .rounded))
                        HStack(spacing: 6) {
                            Text("Pysäkki \(stopCode)")
                            if let stop, let w = walk.walk(to: stop, from: location.location) {
                                Text("·")
                                Image(systemName: "figure.walk")
                                Text("\(Fmt.duration(w.seconds)) · \(Fmt.distance(w.meters))")
                            }
                        }
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.muted)
                    }
                    Spacer()
                    CircleIconButton(systemName: "xmark", action: onClose)
                }

                SectionTitle(text: "Lähdöt")

                TimelineView(.periodic(from: .now, by: 1)) { _ in
                    let now = transit.now
                    let w = stop.flatMap { walk.walk(to: $0, from: location.location) }
                    let upcoming = visits.filter { $0.expected.timeIntervalSince(now) > -30 }.prefix(20)
                    VStack(spacing: 8) {
                        ForEach(Array(upcoming)) { v in
                            row(v, plan: TripPlan.make(v, walk: w, bufferMinutes: 1, now: now))
                        }
                        if upcoming.isEmpty {
                            Text(loaded ? "Ei lähtöjä seuraavan tunnin aikana." : "Haetaan lähtöjä…")
                                .font(.system(size: 14))
                                .foregroundStyle(Theme.muted)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
            }
            .padding(.horizontal, 18)
            .padding(.top, 18)
            .padding(.bottom, 40)
        }
        .scrollIndicators(.hidden)
        .task(id: stopCode) {
            while !Task.isCancelled {
                visits = await transit.departures(for: stopCode, maxAge: 8)
                loaded = true
                try? await Task.sleep(for: .seconds(12))
            }
        }
    }

    private func row(_ v: StopVisit, plan: TripPlan) -> some View {
        let isFav = favorites.contains(line: v.line, stopCode: stopCode, headsign: v.destination)
        let live = v.vehicleRef.flatMap { transit.vehicles[$0] }?.coordinate != nil
        return HStack(spacing: 12) {
            LineBadge(line: v.line, color: transit.uiColor(for: v.line), size: 32)
            VStack(alignment: .leading, spacing: 3) {
                Text(v.destination).font(.system(size: 15, weight: .semibold)).lineLimit(1)
                HStack(spacing: 6) {
                    Text(Fmt.clock(v.expected)).font(Theme.number(12, .semibold))
                    if abs(v.delay) >= 60 {
                        Text(Fmt.delayShort(v.delay))
                            .font(.system(size: 11, weight: .semibold, design: .rounded))
                            .foregroundStyle(Fmt.delayColor(v.delay))
                    }
                    if live {
                        Image(systemName: "dot.radiowaves.up.forward")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundStyle(Theme.good)
                    }
                    if let pace = plan.pace {
                        Label(pace.title, systemImage: pace.symbol)
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(pace.color)
                            .lineLimit(1)
                    }
                }
                .foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 4)
            Text(plan.untilDeparture < 60 ? "Nyt" : "\(Fmt.minutes(plan.untilDeparture)) min")
                .font(Theme.number(17, .bold))
                .foregroundStyle(plan.untilDeparture < 120 ? Theme.accent : .white)
            Button {
                toggleFavorite(v, isFav: isFav)
            } label: {
                Image(systemName: isFav ? "star.fill" : "star")
                    .foregroundStyle(isFav ? Theme.warn : Theme.muted)
                    .frame(width: 30, height: 30)
            }
            .buttonStyle(.plain)
        }
        .padding(12)
        .glassCard(radius: 16)
        .contentShape(Rectangle())
        .onTapGesture {
            if live, let ref = v.vehicleRef { onSelectVehicle(ref) }
        }
    }

    private func toggleFavorite(_ v: StopVisit, isFav: Bool) {
        if isFav, let existing = favorites.favorite(line: v.line, stopCode: stopCode, headsign: v.destination) {
            favorites.remove(existing.id)
        } else {
            let name = transit.stops[stopCode]?.name ?? stopCode
            favorites.add(Favorite(line: v.line, stopCode: stopCode, stopName: name, headsign: v.destination))
        }
    }
}
