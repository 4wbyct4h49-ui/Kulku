import Foundation
import CoreLocation

// Data from Föli's open API (data.foli.fi). Times are Unix seconds.
// Every element is decoded leniently so one odd vehicle never breaks the map.

struct Lossy<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: Decoder) throws { value = try? T(from: decoder) }
}

// MARK: - Live vehicles  (/siri/vm)

struct VehicleResponse: Decodable {
    let serverTime: TimeInterval?
    let vehicles: [String: Vehicle]

    private enum Keys: String, CodingKey { case servertime, result }
    private enum ResultKeys: String, CodingKey { case vehicles }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        serverTime = try? c.decode(TimeInterval.self, forKey: .servertime)
        if let r = try? c.nestedContainer(keyedBy: ResultKeys.self, forKey: .result),
           let dict = try? r.decode([String: Lossy<Vehicle>].self, forKey: .vehicles) {
            vehicles = dict.compactMapValues { $0.value }
        } else {
            vehicles = [:]
        }
    }
}

struct OnwardCall: Decodable, Hashable, Identifiable {
    let stopCode: String
    let stopName: String
    let visit: Int
    let aimed: Date
    let expected: Date

    var id: Int { visit }
    var delay: Int { Int(expected.timeIntervalSince(aimed)) }

    private enum K: String, CodingKey {
        case stoppointref, stoppointname, visitnumber, aimedarrivaltime, expectedarrivaltime, aimeddeparturetime, expecteddeparturetime
    }

    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: K.self)
        stopCode = try c.decode(String.self, forKey: .stoppointref)
        stopName = (try? c.decode(String.self, forKey: .stoppointname)) ?? stopCode
        visit = (try? c.decode(Int.self, forKey: .visitnumber)) ?? 0
        let a = (try? c.decode(TimeInterval.self, forKey: .aimeddeparturetime))
            ?? (try? c.decode(TimeInterval.self, forKey: .aimedarrivaltime)) ?? 0
        let e = (try? c.decode(TimeInterval.self, forKey: .expecteddeparturetime))
            ?? (try? c.decode(TimeInterval.self, forKey: .expectedarrivaltime)) ?? a
        aimed = Date(timeIntervalSince1970: a)
        expected = Date(timeIntervalSince1970: e)
    }
}

struct Vehicle: Decodable, Identifiable, Equatable {
    let id: String
    let line: String
    let destination: String
    let origin: String?
    let monitored: Bool
    let latitude: Double?
    let longitude: Double?
    let delay: Int
    let nextStopCode: String?
    let nextStopName: String?
    let nextExpected: Date?
    let atStop: Bool
    let inCongestion: Bool
    let onward: [OnwardCall]
    let tripRef: String?
    let recordedAt: TimeInterval?

    var coordinate: CLLocationCoordinate2D? {
        guard let la = latitude, let lo = longitude, la != 0, lo != 0 else { return nil }
        return CLLocationCoordinate2D(latitude: la, longitude: lo)
    }

    private enum K: String, CodingKey {
        case vehicleref, lineref, publishedlinename, destinationname, originname, monitored
        case latitude, longitude, delaysecs
        case next_stoppointref, next_stoppointname, next_expectedarrivaltime, next_expecteddeparturetime
        case vehicleatstop, incongestion, onwardcalls, __tripref, recordedattime
    }

    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: K.self)
        id = try c.decode(String.self, forKey: .vehicleref)
        line = (try? c.decode(String.self, forKey: .publishedlinename))
            ?? (try? c.decode(String.self, forKey: .lineref)) ?? "?"
        destination = (try? c.decode(String.self, forKey: .destinationname)) ?? ""
        origin = try? c.decode(String.self, forKey: .originname)
        monitored = (try? c.decode(Bool.self, forKey: .monitored)) ?? false
        latitude = try? c.decode(Double.self, forKey: .latitude)
        longitude = try? c.decode(Double.self, forKey: .longitude)
        delay = (try? c.decode(Int.self, forKey: .delaysecs)) ?? 0
        nextStopCode = try? c.decode(String.self, forKey: .next_stoppointref)
        nextStopName = try? c.decode(String.self, forKey: .next_stoppointname)
        let ne = (try? c.decode(TimeInterval.self, forKey: .next_expecteddeparturetime))
            ?? (try? c.decode(TimeInterval.self, forKey: .next_expectedarrivaltime))
        nextExpected = ne.map { Date(timeIntervalSince1970: $0) }
        atStop = (try? c.decode(Bool.self, forKey: .vehicleatstop)) ?? false
        inCongestion = (try? c.decode(Bool.self, forKey: .incongestion)) ?? false
        onward = (try? c.decode([Lossy<OnwardCall>].self, forKey: .onwardcalls))?.compactMap(\.value) ?? []
        tripRef = try? c.decode(String.self, forKey: .__tripref)
        recordedAt = try? c.decode(TimeInterval.self, forKey: .recordedattime)
    }
}

// MARK: - Departures from one stop  (/siri/sm/{stop})

struct StopResponse: Decodable {
    let serverTime: TimeInterval?
    let visits: [StopVisit]

    private enum Keys: String, CodingKey { case servertime, result }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        serverTime = try? c.decode(TimeInterval.self, forKey: .servertime)
        visits = (try? c.decode([Lossy<StopVisit>].self, forKey: .result))?.compactMap(\.value) ?? []
    }
}

struct StopVisit: Decodable, Identifiable, Hashable {
    let id: String
    let line: String
    let destination: String
    let monitored: Bool
    let vehicleRef: String?
    let aimed: Date
    let expected: Date
    let delay: Int

    private enum K: String, CodingKey {
        case lineref, destinationdisplay, monitored, vehicleref, delay, __tripref
        case aimeddeparturetime, expecteddeparturetime, aimedarrivaltime, expectedarrivaltime
    }

    init(from d: Decoder) throws {
        let c = try d.container(keyedBy: K.self)
        line = try c.decode(String.self, forKey: .lineref)
        destination = (try? c.decode(String.self, forKey: .destinationdisplay)) ?? ""
        monitored = (try? c.decode(Bool.self, forKey: .monitored)) ?? false
        vehicleRef = try? c.decode(String.self, forKey: .vehicleref)
        let a = (try? c.decode(TimeInterval.self, forKey: .aimeddeparturetime))
            ?? (try? c.decode(TimeInterval.self, forKey: .aimedarrivaltime)) ?? 0
        let e = (try? c.decode(TimeInterval.self, forKey: .expecteddeparturetime))
            ?? (try? c.decode(TimeInterval.self, forKey: .expectedarrivaltime)) ?? a
        aimed = Date(timeIntervalSince1970: a)
        expected = Date(timeIntervalSince1970: e)
        delay = (try? c.decode(Int.self, forKey: .delay)) ?? Int(e - a)
        let trip = (try? c.decode(String.self, forKey: .__tripref)) ?? "\(line)-\(Int(a))"
        id = trip
    }

    func matches(_ fav: Favorite) -> Bool {
        guard line.caseInsensitiveCompare(fav.line) == .orderedSame else { return false }
        if let h = fav.headsign, !h.isEmpty { return destination == h }
        return true
    }
}

// MARK: - Static GTFS data

struct GTFSIndex: Decodable { let latest: String }

struct GTFSStop: Decodable {
    let stop_code: String?
    let stop_name: String
    let stop_lat: Double
    let stop_lon: Double
}

struct GTFSRoute: Decodable {
    let route_short_name: String
    let route_long_name: String?
    let route_color: String?
}

struct GTFSTrip: Decodable {
    let shape_id: String?
    let trip_headsign: String?
}

struct ShapePoint: Decodable {
    let lat: Double
    let lon: Double
}

// MARK: - App-side models

struct Stop: Identifiable, Hashable {
    let code: String
    let name: String
    let latitude: Double
    let longitude: Double

    var id: String { code }
    var coordinate: CLLocationCoordinate2D { .init(latitude: latitude, longitude: longitude) }
    var location: CLLocation { CLLocation(latitude: latitude, longitude: longitude) }
}

struct Route: Identifiable, Hashable {
    let line: String
    let name: String
    let colorHex: String
    var id: String { line }
}

struct Favorite: Codable, Identifiable, Hashable {
    var id = UUID()
    var line: String
    var stopCode: String
    var stopName: String
    var headsign: String?
    var label: String?
    var bufferMinutes: Int = 1
    var notify: Bool = false
}
