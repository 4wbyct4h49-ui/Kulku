import SwiftUI
import UIKit
import CoreLocation
import Observation

/// Live state of every Föli bus, plus the static stop and line data.
@MainActor
@Observable
final class TransitStore {
    private(set) var vehicles: [String: Vehicle] = [:]
    private(set) var headings: [String: Double] = [:]
    private(set) var speeds: [String: Double] = [:]       // km/h
    private(set) var stops: [String: Stop] = [:]
    private(set) var stopList: [Stop] = []
    private(set) var routes: [String: Route] = [:]        // keyed by uppercased line number
    private(set) var lastUpdate: Date?
    private(set) var isOnline = true

    @ObservationIgnored private var clockOffset: TimeInterval = 0
    @ObservationIgnored private var gtfsVersion: String?
    @ObservationIgnored private var samples: [String: (CLLocationCoordinate2D, TimeInterval)] = [:]
    @ObservationIgnored private var headingAnchors: [String: CLLocationCoordinate2D] = [:]
    @ObservationIgnored private var shapeCache: [String: [CLLocationCoordinate2D]] = [:]
    @ObservationIgnored private var departureCache: [String: CachedDepartures] = [:]

    private struct CachedDepartures {
        let fetched: Date
        let visits: [StopVisit]
    }

    /// Current time corrected to Föli's server clock.
    var now: Date { Date().addingTimeInterval(clockOffset) }

    var sortedVehicles: [Vehicle] {
        vehicles.values.filter { $0.coordinate != nil }.sorted { $0.id < $1.id }
    }

    var sortedRoutes: [Route] {
        routes.values.sorted { $0.line.localizedStandardCompare($1.line) == .orderedAscending }
    }

    // MARK: Loop

    func run() async {
        Task { await loadStatic() }
        while !Task.isCancelled {
            await refreshVehicles()
            try? await Task.sleep(for: .seconds(4))
        }
    }

    func refreshVehicles() async {
        do {
            let response = try await FoliAPI.vehicles()
            if let server = response.serverTime {
                let offset = server - Date().timeIntervalSince1970
                clockOffset = abs(offset) > 3 ? offset : 0
            }
            track(response.vehicles)
            withAnimation(.linear(duration: 1.4)) {
                vehicles = response.vehicles
            }
            lastUpdate = Date()
            isOnline = true
        } catch {
            isOnline = false
        }
    }

    private func track(_ fresh: [String: Vehicle]) {
        for (id, v) in fresh {
            guard let c = v.coordinate else { continue }
            if let anchor = headingAnchors[id] {
                if anchor.distance(to: c) > 8 {
                    headings[id] = anchor.bearing(to: c)
                    headingAnchors[id] = c
                }
            } else {
                headingAnchors[id] = c
            }
            let t = v.recordedAt ?? Date().timeIntervalSince1970
            if let sample = samples[id], t > sample.1 {
                let kmh = sample.0.distance(to: c) / (t - sample.1) * 3.6
                if kmh < 110 { speeds[id] = kmh }
                samples[id] = (c, t)
            } else if samples[id] == nil {
                samples[id] = (c, t)
            }
        }
    }

    /// Travel direction: measured from movement, else towards the next stop.
    func heading(for v: Vehicle) -> Double? {
        if let h = headings[v.id] { return h }
        if let c = v.coordinate, let code = v.nextStopCode, let s = stops[code], c.distance(to: s.coordinate) > 15 {
            return c.bearing(to: s.coordinate)
        }
        return nil
    }

    // MARK: Lines and stops

    func route(_ line: String) -> Route? { routes[line.uppercased()] }

    func uiColor(for line: String) -> UIColor {
        guard let hex = route(line)?.colorHex, !hex.isEmpty else { return UIColor(Theme.accent) }
        return UIColor(hex: hex).vivid
    }

    func color(for line: String) -> Color { Color(uiColor: uiColor(for: line)) }

    func nearestStops(to location: CLLocation?, limit: Int) -> [Stop] {
        guard let location else { return [] }
        // Cheap flat-earth distance is plenty for ranking stops within a city.
        let lat = location.coordinate.latitude, lon = location.coordinate.longitude
        let k = cos(lat * .pi / 180)
        return stopList
            .map { s -> (Stop, Double) in
                let dy = s.latitude - lat, dx = (s.longitude - lon) * k
                return (s, dx * dx + dy * dy)
            }
            .sorted { $0.1 < $1.1 }
            .prefix(limit)
            .map { $0.0 }
    }

    func searchStops(_ query: String, limit: Int = 30) -> [Stop] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return [] }
        let exact = stopList.filter { $0.code.caseInsensitiveCompare(q) == .orderedSame }
        let named = stopList.filter { $0.name.localizedCaseInsensitiveContains(q) }
            .sorted { a, b in
                let ap = a.name.lowercased().hasPrefix(q.lowercased())
                let bp = b.name.lowercased().hasPrefix(q.lowercased())
                return ap != bp ? ap : a.name < b.name
            }
        return Array((exact + named).prefix(limit))
    }

    func searchRoutes(_ query: String) -> [Route] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return [] }
        return sortedRoutes.filter {
            $0.line.lowercased().hasPrefix(q.lowercased()) || $0.name.localizedCaseInsensitiveContains(q)
        }
    }

    // MARK: Departures and route shapes

    func departures(for stopCode: String, maxAge: TimeInterval = 15) async -> [StopVisit] {
        if let cached = departureCache[stopCode], Date().timeIntervalSince(cached.fetched) < maxAge {
            return cached.visits
        }
        guard let response = try? await FoliAPI.departures(stop: stopCode) else {
            return departureCache[stopCode]?.visits ?? []
        }
        let visits = response.visits.sorted { $0.expected < $1.expected }
        departureCache[stopCode] = CachedDepartures(fetched: Date(), visits: visits)
        return visits
    }

    func shape(tripRef: String?) async -> [CLLocationCoordinate2D] {
        guard let tripRef, !tripRef.isEmpty else { return [] }
        if let cached = shapeCache[tripRef] { return cached }
        guard let version = await ensureVersion(),
              let trips = try? await FoliAPI.trip(tripRef, version: version),
              let shapeID = trips.first?.shape_id,
              let points = try? await FoliAPI.shape(shapeID, version: version)
        else { return [] }
        var coords: [CLLocationCoordinate2D] = []
        coords.reserveCapacity(points.count)
        for p in points {
            let c = CLLocationCoordinate2D(latitude: p.lat, longitude: p.lon)
            if let last = coords.last, last.distance(to: c) < 4 { continue }
            coords.append(c)
        }
        shapeCache[tripRef] = coords
        return coords
    }

    // MARK: Static GTFS (cached on disk, refreshed each launch)

    private func ensureVersion() async -> String? {
        if let gtfsVersion { return gtfsVersion }
        gtfsVersion = try? await FoliAPI.gtfsVersion()
        return gtfsVersion
    }

    private static func cacheURL(_ name: String) -> URL {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent(name)
    }

    private func loadStatic() async {
        if let s = try? Data(contentsOf: Self.cacheURL("stops.json")) { applyStops(s) }
        if let r = try? Data(contentsOf: Self.cacheURL("routes.json")) { applyRoutes(r) }

        for attempt in 0..<5 {
            if let version = await ensureVersion() {
                if let s = try? await FoliAPI.stopsData(version: version), applyStops(s) {
                    try? s.write(to: Self.cacheURL("stops.json"))
                }
                if let r = try? await FoliAPI.routesData(version: version), applyRoutes(r) {
                    try? r.write(to: Self.cacheURL("routes.json"))
                }
                if !stopList.isEmpty && !routes.isEmpty { return }
            }
            try? await Task.sleep(for: .seconds(Double(3 + attempt * 5)))
        }
    }

    @discardableResult
    private func applyStops(_ data: Data) -> Bool {
        guard let raw = try? JSONDecoder().decode([String: Lossy<GTFSStop>].self, from: data) else { return false }
        var dict: [String: Stop] = [:]
        for (key, value) in raw {
            guard let s = value.value else { continue }
            let code = (s.stop_code?.isEmpty == false ? s.stop_code! : key)
            dict[code] = Stop(code: code, name: s.stop_name, latitude: s.stop_lat, longitude: s.stop_lon)
        }
        guard !dict.isEmpty else { return false }
        stops = dict
        stopList = Array(dict.values)
        return true
    }

    @discardableResult
    private func applyRoutes(_ data: Data) -> Bool {
        guard let raw = try? JSONDecoder().decode([Lossy<GTFSRoute>].self, from: data) else { return false }
        var dict: [String: Route] = [:]
        for r in raw.compactMap(\.value) {
            dict[r.route_short_name.uppercased()] = Route(line: r.route_short_name,
                                                          name: r.route_long_name ?? "",
                                                          colorHex: r.route_color ?? "")
        }
        guard !dict.isEmpty else { return false }
        routes = dict
        return true
    }
}
