import SwiftUI
import UIKit

struct HomeView: View {
    @Environment(TransitStore.self) private var transit
    @Environment(FavoritesStore.self) private var favorites
    @Environment(LocationManager.self) private var location

    @Binding var lineFilter: String?
    let onSelectVehicle: (String) -> Void
    let onSelectStop: (String) -> Void

    @State private var showAdd = false
    @State private var query = ""
    @FocusState private var searching: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                header
                searchField

                if !query.isEmpty {
                    SearchResults(query: query, onLine: { line in
                        lineFilter = line
                        query = ""
                        searching = false
                    }, onStop: { code in
                        query = ""
                        searching = false
                        onSelectStop(code)
                    })
                } else {
                    if let lineFilter {
                        filterChip(lineFilter)
                    }

                    SectionTitle(text: "Omat bussit")
                    if favorites.items.isEmpty {
                        emptyFavorites
                    } else {
                        ForEach(favorites.items) { fav in
                            FavoriteCard(favorite: fav, onSelectVehicle: onSelectVehicle, onSelectStop: onSelectStop)
                        }
                    }

                    if location.location != nil {
                        SectionTitle(text: "Lähellä sinua")
                        NearbyStops(onSelectStop: onSelectStop)
                    } else if !location.isAuthorized {
                        locationHint
                    }
                }
            }
            .padding(.horizontal, 18)
            .padding(.top, 18)
            .padding(.bottom, 40)
        }
        .scrollIndicators(.hidden)
        .sheet(isPresented: $showAdd) {
            AddFavoriteView()
                .environment(transit)
                .environment(favorites)
                .environment(location)
                .preferredColorScheme(.dark)
                .presentationBackground(.ultraThinMaterial)
                .presentationCornerRadius(32)
        }
    }

    // MARK: Pieces

    private var header: some View {
        HStack(alignment: .center) {
            VStack(alignment: .leading, spacing: 3) {
                Text("Kulku")
                    .font(.system(size: 30, weight: .bold, design: .rounded))
                    .foregroundStyle(
                        LinearGradient(colors: [.white, Theme.accent.opacity(0.85)], startPoint: .leading, endPoint: .trailing))
                TimelineView(.periodic(from: .now, by: 1)) { ctx in
                    HStack(spacing: 7) {
                        LiveDot(color: transit.isOnline ? Theme.good : Theme.bad)
                        Text(statusText(now: ctx.date))
                            .font(.system(size: 12, weight: .medium, design: .rounded))
                            .foregroundStyle(Theme.muted)
                            .monospacedDigit()
                    }
                }
            }
            Spacer()
            CircleIconButton(systemName: "plus") { showAdd = true }
        }
    }

    private func statusText(now: Date) -> String {
        guard let last = transit.lastUpdate else { return "Yhdistetään…" }
        if !transit.isOnline { return "Ei yhteyttä · yritetään uudelleen" }
        let ago = max(0, Int(now.timeIntervalSince(last)))
        let moving = transit.vehicles.values.filter(\.monitored).count
        return "Live · \(moving) bussia liikkeellä · \(ago) s sitten"
    }

    private var searchField: some View {
        HStack(spacing: 10) {
            Image(systemName: "magnifyingglass").foregroundStyle(Theme.muted)
            TextField("Hae linjaa tai pysäkkiä", text: $query)
                .focused($searching)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.search)
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted)
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(Color.white.opacity(0.08)))
    }

    private func filterChip(_ line: String) -> some View {
        HStack(spacing: 10) {
            LineBadge(line: line, color: transit.uiColor(for: line), size: 26)
            Text("Kartalla vain linja \(line)")
                .font(.system(size: 14, weight: .semibold, design: .rounded))
            Spacer()
            Button("Näytä kaikki") { lineFilter = nil }
                .font(.system(size: 13, weight: .semibold))
        }
        .padding(12)
        .glassCard(tint: transit.color(for: line), radius: 16)
    }

    private var emptyFavorites: some View {
        Button { showAdd = true } label: {
            HStack(spacing: 14) {
                ZStack {
                    Circle().fill(Theme.accent.opacity(0.15)).frame(width: 46, height: 46)
                    Image(systemName: "star.fill").foregroundStyle(Theme.accent)
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text("Lisää oma bussisi")
                        .font(.system(size: 16, weight: .semibold, design: .rounded))
                    Text("Valitse pysäkki ja linja. Kulku kertoo, milloin lähteä ja ehditkö kävellen.")
                        .font(.system(size: 13))
                        .foregroundStyle(Theme.muted)
                        .multilineTextAlignment(.leading)
                }
                Spacer(minLength: 0)
            }
            .padding(16)
            .glassCard(tint: Theme.accent)
        }
        .buttonStyle(.plain)
    }

    private var locationHint: some View {
        HStack(spacing: 12) {
            Image(systemName: "location.slash").foregroundStyle(Theme.warn)
            Text("Salli sijainti, niin näet kävelyajan pysäkille ja milloin pitää lähteä.")
                .font(.system(size: 13))
                .foregroundStyle(Theme.muted)
            Spacer(minLength: 0)
            Button("Asetukset") {
                if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            }
            .font(.system(size: 13, weight: .semibold))
        }
        .padding(14)
        .glassCard(tint: Theme.warn, radius: 16)
    }
}

// MARK: - Search

struct SearchResults: View {
    @Environment(TransitStore.self) private var transit
    let query: String
    let onLine: (String) -> Void
    let onStop: (String) -> Void

    var body: some View {
        let lines = Array(transit.searchRoutes(query).prefix(8))
        let stops = transit.searchStops(query, limit: 25)
        VStack(alignment: .leading, spacing: 10) {
            if !lines.isEmpty {
                SectionTitle(text: "Linjat")
                ForEach(lines) { r in
                    Button { onLine(r.line) } label: {
                        HStack(spacing: 12) {
                            LineBadge(line: r.line, color: transit.uiColor(for: r.line), size: 30)
                            Text(r.name).font(.system(size: 14)).foregroundStyle(.white).lineLimit(1)
                            Spacer()
                            let live = transit.vehicles.values.filter { $0.line.caseInsensitiveCompare(r.line) == .orderedSame }.count
                            Text("\(live) liikkeellä").font(.system(size: 12)).foregroundStyle(Theme.muted)
                        }
                        .padding(.vertical, 4)
                    }
                    .buttonStyle(.plain)
                }
            }
            if !stops.isEmpty {
                SectionTitle(text: "Pysäkit")
                ForEach(stops) { s in
                    Button { onStop(s.code) } label: {
                        HStack(spacing: 12) {
                            Image(systemName: "bus.fill")
                                .font(.system(size: 13))
                                .frame(width: 30, height: 30)
                                .background(Circle().fill(Color.white.opacity(0.08)))
                            VStack(alignment: .leading, spacing: 1) {
                                Text(s.name).font(.system(size: 15, weight: .medium)).foregroundStyle(.white)
                                Text("Pysäkki \(s.code)").font(.system(size: 12)).foregroundStyle(Theme.muted)
                            }
                            Spacer()
                            Image(systemName: "chevron.right").font(.system(size: 12)).foregroundStyle(Theme.muted)
                        }
                        .padding(.vertical, 3)
                    }
                    .buttonStyle(.plain)
                }
            }
            if lines.isEmpty && stops.isEmpty {
                Text(transit.stopList.isEmpty ? "Ladataan pysäkkejä…" : "Ei tuloksia haulle \"\(query)\"")
                    .font(.system(size: 14))
                    .foregroundStyle(Theme.muted)
                    .padding(.top, 8)
            }
        }
    }
}
