import SwiftUI

/// Three quick steps: stop → line → settings.
struct AddFavoriteView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(TransitStore.self) private var transit
    @Environment(LocationManager.self) private var location

    @State private var query = ""

    var body: some View {
        NavigationStack {
            List {
                if query.isEmpty {
                    let near = transit.nearestStops(to: location.location, limit: 8)
                    if !near.isEmpty {
                        Section("Lähimmät pysäkit") {
                            ForEach(near) { stopLink($0) }
                        }
                    } else {
                        Text("Hae pysäkkiä nimellä tai numerolla.")
                            .foregroundStyle(Theme.muted)
                    }
                } else {
                    Section("Pysäkit") {
                        ForEach(transit.searchStops(query, limit: 40)) { stopLink($0) }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Pysäkin nimi tai numero")
            .navigationTitle("Valitse pysäkki")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Peruuta") { dismiss() } }
            }
        }
    }

    private func stopLink(_ stop: Stop) -> some View {
        NavigationLink {
            PickLineView(stop: stop, onDone: { dismiss() })
        } label: {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(stop.name).font(.system(size: 16, weight: .medium))
                    Text("Pysäkki \(stop.code)").font(.system(size: 12)).foregroundStyle(Theme.muted)
                }
                Spacer()
                if let loc = location.location {
                    Text(Fmt.distance(loc.distance(from: stop.location)))
                        .font(.system(size: 12)).foregroundStyle(Theme.muted)
                }
            }
        }
        .listRowBackground(Color.white.opacity(0.05))
    }
}

private struct LineOption: Hashable, Identifiable {
    let line: String
    let headsign: String
    var id: String { line + "|" + headsign }
}

struct PickLineView: View {
    @Environment(TransitStore.self) private var transit
    let stop: Stop
    let onDone: () -> Void

    @State private var options: [LineOption] = []
    @State private var loaded = false
    @State private var manualLine = ""

    var body: some View {
        List {
            Section {
                if !loaded {
                    HStack { ProgressView(); Text("Haetaan linjoja…").foregroundStyle(Theme.muted) }
                }
                ForEach(options) { o in
                    NavigationLink {
                        ConfigureFavoriteView(stop: stop, line: o.line, headsign: o.headsign, onDone: onDone)
                    } label: {
                        HStack(spacing: 12) {
                            LineBadge(line: o.line, color: transit.uiColor(for: o.line), size: 30)
                            Text("→ \(o.headsign)").font(.system(size: 15, weight: .medium))
                        }
                    }
                    .listRowBackground(Color.white.opacity(0.05))
                }
            } header: {
                Text("Linjat, jotka lähtevät tältä pysäkiltä")
            } footer: {
                Text("Lista perustuu seuraavan tunnin lähtöihin.")
            }

            Section("Puuttuuko linja?") {
                HStack {
                    TextField("Linjan numero, esim. 9A", text: $manualLine)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                    if !manualLine.trimmingCharacters(in: .whitespaces).isEmpty {
                        NavigationLink("Jatka") {
                            ConfigureFavoriteView(stop: stop, line: manualLine.trimmingCharacters(in: .whitespaces).uppercased(),
                                                  headsign: nil, onDone: onDone)
                        }
                        .fixedSize()
                    }
                }
                .listRowBackground(Color.white.opacity(0.05))
            }
        }
        .scrollContentBackground(.hidden)
        .navigationTitle(stop.name)
        .navigationBarTitleDisplayMode(.inline)
        .task {
            let visits = await transit.departures(for: stop.code, maxAge: 30)
            var seen = Set<LineOption>()
            var list: [LineOption] = []
            for v in visits {
                let o = LineOption(line: v.line, headsign: v.destination)
                if seen.insert(o).inserted { list.append(o) }
            }
            options = list.sorted {
                $0.line.localizedStandardCompare($1.line) == .orderedAscending
                    || ($0.line == $1.line && $0.headsign < $1.headsign)
            }
            loaded = true
        }
    }
}

struct ConfigureFavoriteView: View {
    @Environment(TransitStore.self) private var transit
    @Environment(FavoritesStore.self) private var favorites

    let stop: Stop
    let line: String
    let headsign: String?
    let onDone: () -> Void

    @State private var label = ""
    @State private var buffer = 1
    @State private var notify = false

    var body: some View {
        Form {
            Section {
                HStack(spacing: 14) {
                    LineBadge(line: line, color: transit.uiColor(for: line), size: 40)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(stop.name).font(.system(size: 17, weight: .semibold, design: .rounded))
                        Text(headsign.map { "→ \($0)" } ?? "Kaikki suunnat")
                            .font(.system(size: 13)).foregroundStyle(Theme.muted)
                    }
                }
                .padding(.vertical, 6)
            }
            .listRowBackground(Color.white.opacity(0.05))

            Section {
                TextField("Nimi, esim. Töihin", text: $label)
                Stepper(value: $buffer, in: 0...10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Varmuusmarginaali: \(buffer) min")
                        Text("Aika pysäkillä ennen bussia").font(.system(size: 12)).foregroundStyle(Theme.muted)
                    }
                }
                Toggle(isOn: $notify) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Muistuta kun pitää lähteä")
                        Text("Ilmoitus lähtöhetkellä kävelyaika huomioiden").font(.system(size: 12)).foregroundStyle(Theme.muted)
                    }
                }
                .onChange(of: notify) { _, on in if on { Notifier.requestAuthorization() } }
            }
            .listRowBackground(Color.white.opacity(0.05))

            Section {
                Button {
                    let trimmed = label.trimmingCharacters(in: .whitespaces)
                    favorites.add(Favorite(line: line, stopCode: stop.code, stopName: stop.name,
                                           headsign: headsign, label: trimmed.isEmpty ? nil : trimmed,
                                           bufferMinutes: buffer, notify: notify))
                    onDone()
                } label: {
                    HStack {
                        Spacer()
                        Label("Tallenna suosikiksi", systemImage: "star.fill")
                            .font(.system(size: 16, weight: .bold, design: .rounded))
                        Spacer()
                    }
                    .padding(.vertical, 4)
                }
                .listRowBackground(Theme.accent.opacity(0.22))
            }
        }
        .scrollContentBackground(.hidden)
        .navigationTitle("Linja \(line)")
        .navigationBarTitleDisplayMode(.inline)
    }
}
