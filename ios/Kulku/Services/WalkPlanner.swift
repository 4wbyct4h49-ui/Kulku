import SwiftUI
import MapKit
import Observation

struct WalkInfo {
    let seconds: TimeInterval     // at normal walking pace
    let meters: CLLocationDistance
    let from: CLLocation
    let computed: Date
    let routed: Bool              // true when Apple Maps walking directions were used
}

/// Walking time from the user to a stop, using Apple Maps walking ETAs.
@MainActor
@Observable
final class WalkPlanner {
    private(set) var cache: [String: WalkInfo] = [:]
    @ObservationIgnored private var inflight: Set<String> = []

    static let walkSpeed = 1.35    // m/s, ordinary walk
    static let briskSpeed = 1.9    // m/s, hurried walk
    static let runSpeed = 3.1      // m/s, jog/run

    func walk(to stop: Stop, from location: CLLocation?) -> WalkInfo? {
        guard let location else { return nil }
        if let cached = cache[stop.code],
           cached.from.distance(from: location) < 35,
           Date().timeIntervalSince(cached.computed) < 240 {
            return cached
        }
        request(stop: stop, from: location)
        let straight = location.distance(from: stop.location)
        let estimate = WalkInfo(seconds: straight * 1.3 / Self.walkSpeed, meters: straight * 1.3,
                                from: location, computed: Date(), routed: false)
        // A recent routed result stays better than a straight-line guess while a new one is fetched.
        if let cached = cache[stop.code], cached.routed, cached.from.distance(from: location) < 150 {
            return cached
        }
        return estimate
    }

    private func request(stop: Stop, from location: CLLocation) {
        guard !inflight.contains(stop.code) else { return }
        inflight.insert(stop.code)
        Task {
            defer { inflight.remove(stop.code) }
            let req = MKDirections.Request()
            req.source = MKMapItem(placemark: MKPlacemark(coordinate: location.coordinate))
            req.destination = MKMapItem(placemark: MKPlacemark(coordinate: stop.coordinate))
            req.transportType = .walking
            if let eta = try? await MKDirections(request: req).calculateETA() {
                cache[stop.code] = WalkInfo(seconds: eta.expectedTravelTime, meters: eta.distance,
                                            from: location, computed: Date(), routed: true)
            } else {
                let straight = location.distance(from: stop.location)
                cache[stop.code] = WalkInfo(seconds: straight * 1.3 / Self.walkSpeed, meters: straight * 1.3,
                                            from: location, computed: Date(), routed: false)
            }
        }
    }
}

// MARK: - When to leave

enum Pace: Int {
    case atStop, relaxed, leaveNow, brisk, run, missed

    var title: String {
        switch self {
        case .atStop: "Olet pysäkillä"
        case .relaxed: "Ehdit kävellen"
        case .leaveNow: "Lähde nyt"
        case .brisk: "Kävele reippaasti"
        case .run: "Juokse!"
        case .missed: "Et ehdi"
        }
    }

    var symbol: String {
        switch self {
        case .atStop: "figure.stand"
        case .relaxed: "figure.walk"
        case .leaveNow: "figure.walk.motion"
        case .brisk: "figure.walk.motion"
        case .run: "figure.run"
        case .missed: "xmark.circle"
        }
    }

    var color: Color {
        switch self {
        case .atStop, .relaxed: Theme.good
        case .leaveNow: Theme.accent
        case .brisk: Theme.warn
        case .run: Theme.hot
        case .missed: Theme.bad
        }
    }
}

struct TripPlan {
    let visit: StopVisit
    let walk: WalkInfo?
    let leaveAt: Date
    let pace: Pace?
    let untilDeparture: TimeInterval
    let untilLeave: TimeInterval

    static func make(_ visit: StopVisit, walk: WalkInfo?, bufferMinutes: Int, now: Date) -> TripPlan {
        let until = visit.expected.timeIntervalSince(now)
        guard let walk else {
            return TripPlan(visit: visit, walk: nil, leaveAt: visit.expected, pace: nil,
                            untilDeparture: until, untilLeave: until)
        }
        let buffer = TimeInterval(bufferMinutes * 60)
        let leaveAt = visit.expected.addingTimeInterval(-walk.seconds - buffer)
        let untilLeave = leaveAt.timeIntervalSince(now)
        let pace: Pace
        if walk.meters < 45 {
            pace = until > -20 ? .atStop : .missed
        } else if untilLeave > 60 {
            pace = .relaxed
        } else if until >= walk.seconds {
            pace = .leaveNow
        } else if until >= walk.meters / WalkPlanner.briskSpeed {
            pace = .brisk
        } else if until >= walk.meters / WalkPlanner.runSpeed {
            pace = .run
        } else {
            pace = .missed
        }
        return TripPlan(visit: visit, walk: walk, leaveAt: leaveAt, pace: pace,
                        untilDeparture: until, untilLeave: untilLeave)
    }
}
