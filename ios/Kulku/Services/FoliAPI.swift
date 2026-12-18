import Foundation

/// Thin client for Föli's open data: https://data.foli.fi
enum FoliAPI {
    static let base = "https://data.foli.fi"

    private static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 15
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.httpAdditionalHeaders = ["Accept": "application/json"]
        return URLSession(configuration: c)
    }()

    enum APIError: Error { case badStatus(Int), badURL }

    static func data(_ path: String) async throws -> Data {
        guard let url = URL(string: base + path) else { throw APIError.badURL }
        let (data, response) = try await session.data(from: url)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw APIError.badStatus(http.statusCode)
        }
        return data
    }

    static func get<T: Decodable>(_ path: String, as type: T.Type) async throws -> T {
        try JSONDecoder().decode(T.self, from: try await data(path))
    }

    private static func escape(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? s
    }

    static func vehicles() async throws -> VehicleResponse {
        try await get("/siri/vm", as: VehicleResponse.self)
    }

    static func departures(stop code: String) async throws -> StopResponse {
        try await get("/siri/sm/\(escape(code))", as: StopResponse.self)
    }

    static func gtfsVersion() async throws -> String {
        try await get("/gtfs/", as: GTFSIndex.self).latest
    }

    static func stopsData(version: String) async throws -> Data {
        try await data("/gtfs/v0/\(version)/stops")
    }

    static func routesData(version: String) async throws -> Data {
        try await data("/gtfs/v0/\(version)/routes")
    }

    static func trip(_ tripRef: String, version: String) async throws -> [GTFSTrip] {
        try await get("/gtfs/v0/\(version)/trips/trip/\(escape(tripRef))", as: [GTFSTrip].self)
    }

    static func shape(_ id: String, version: String) async throws -> [ShapePoint] {
        try await get("/gtfs/v0/\(version)/shapes/\(escape(id))", as: [ShapePoint].self)
    }
}
