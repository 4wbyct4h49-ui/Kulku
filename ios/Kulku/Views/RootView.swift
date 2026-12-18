import SwiftUI
import MapKit

enum MapFocus: Hashable {
    case vehicle(String)
    case stop(String)
}

enum SheetSize {
    static let peek = PresentationDetent.height(150)
    static let mid = PresentationDetent.fraction(0.48)
}

struct RootView: View {
    @Environment(TransitStore.self) private var transit
    @Environment(FavoritesStore.self) private var favorites
    @Environment(LocationManager.self) private var location
    @Environment(WalkPlanner.self) private var walk

    @State private var camera: MapCameraPosition = .camera(
        MapCamera(centerCoordinate: .turku, distance: 5200, heading: 0, pitch: 58))
    @State private var mapHeading: Double = 0
    @State private var mapDistance: Double = 5200
    @State private var focus: MapFocus?
    @State private var follow = true
    @State private var routeShape: [CLLocationCoordinate2D] = []
    @State private var lineFilter: String?
    @State private var detent: PresentationDetent = SheetSize.mid
    @State private var centeredOnUser = false

    var body: some View {
        map
            .ignoresSafeArea()
            .overlay(alignment: .top) { topFade }
            .sheet(isPresented: .constant(true)) {
                SheetContent(
                    focus: $focus,
                    follow: $follow,
                    lineFilter: $lineFilter,
                    onSelectVehicle: { select(vehicleID: $0) },
                    onSelectStop: { select(stopCode: $0) },
                    onClose: close
                )
                .environment(transit)
                .environment(favorites)
                .environment(location)
                .environment(walk)
                .preferredColorScheme(.dark)
                .presentationDetents([SheetSize.peek, SheetSize.mid, .large], selection: $detent)
                .presentationBackgroundInteraction(.enabled(upThrough: SheetSize.mid))
                .presentationBackground(.ultraThinMaterial)
                .presentationCornerRadius(32)
                .presentationDragIndicator(.visible)
                .interactiveDismissDisabled()
            }
            .onChange(of: transit.lastUpdate) { _, _ in followSelectedVehicle() }
            .onChange(of: location.location) { _, newValue in centerOnUserOnce(newValue) }
    }

    // MARK: Map

    private var map: some View {
        Map(position: $camera) {
            UserAnnotation()

            if routeShape.count > 1 {
                MapPolyline(coordinates: routeShape)
                    .stroke(focusColor.opacity(0.28), style: StrokeStyle(lineWidth: 14, lineCap: .round, lineJoin: .round))
                MapPolyline(coordinates: routeShape)
                    .stroke(focusColor, style: StrokeStyle(lineWidth: 4.5, lineCap: .round, lineJoin: .round))
            }

            ForEach(favoriteStops) { stop in
                Annotation(stop.name, coordinate: stop.coordinate, anchor: .bottom) {
                    StopBeacon(name: stop.name, highlighted: focusedStopCode == stop.code)
                        .onTapGesture { select(stopCode: stop.code) }
                }
                .annotationTitles(.hidden)
            }

            if let stop = focusedExtraStop {
                Annotation(stop.name, coordinate: stop.coordinate, anchor: .bottom) {
                    StopBeacon(name: stop.name, highlighted: true)
                }
                .annotationTitles(.hidden)
            }

            ForEach(visibleVehicles) { v in
                Annotation(v.line, coordinate: v.coordinate ?? .turku, anchor: .center) {
                    BusMarker(
                        line: v.line,
                        color: transit.uiColor(for: v.line),
                        heading: transit.heading(for: v).map { $0 - mapHeading },
                        selected: focusedVehicleID == v.id,
                        dimmed: isDimmed(v),
                        late: v.delay >= 180
                    )
                    .onTapGesture { select(vehicleID: v.id) }
                }
                .annotationTitles(.hidden)
            }
        }
        .mapStyle(.standard(elevation: .realistic, emphasis: .muted, pointsOfInterest: .excludingAll, showsTraffic: false))
        .mapControls {
            MapUserLocationButton()
            MapCompass()
            MapPitchToggle()
        }
        .onMapCameraChange(frequency: .continuous) { context in
            mapHeading = context.camera.heading
            mapDistance = context.camera.distance
        }
        .onChange(of: camera.positionedByUser) { _, byUser in
            if byUser { follow = false }
        }
    }

    private var topFade: some View {
        LinearGradient(colors: [.black.opacity(0.55), .clear], startPoint: .top, endPoint: .bottom)
            .frame(height: 110)
            .ignoresSafeArea()
            .allowsHitTesting(false)
    }

    // MARK: Derived

    private var focusedVehicleID: String? {
        if case .vehicle(let id) = focus { return id }
        return nil
    }

    private var focusedStopCode: String? {
        if case .stop(let code) = focus { return code }
        return nil
    }

    private var focusedExtraStop: Stop? {
        guard let code = focusedStopCode, !favorites.stopCodes.contains(code) else { return nil }
        return transit.stops[code]
    }

    private var favoriteStops: [Stop] {
        favorites.stopCodes.compactMap { transit.stops[$0] }.sorted { $0.code < $1.code }
    }

    private var visibleVehicles: [Vehicle] {
        let all = transit.sortedVehicles
        guard let lineFilter else { return all }
        return all.filter { $0.line.caseInsensitiveCompare(lineFilter) == .orderedSame || $0.id == focusedVehicleID }
    }

    private var focusColor: Color {
        if let id = focusedVehicleID, let v = transit.vehicles[id] { return transit.color(for: v.line) }
        return Theme.accent
    }

    private func isDimmed(_ v: Vehicle) -> Bool {
        if let id = focusedVehicleID { return id != v.id && v.line != transit.vehicles[id]?.line }
        return !v.monitored
    }

    // MARK: Actions

    private func select(vehicleID: String) {
        focus = .vehicle(vehicleID)
        follow = true
        if detent == .large { detent = SheetSize.mid }
        routeShape = []
        guard let v = transit.vehicles[vehicleID] else { return }
        moveCamera(to: v, distance: 1100, duration: 1.1)
        Task {
            let shape = await transit.shape(tripRef: v.tripRef)
            if focusedVehicleID == vehicleID {
                withAnimation(.easeInOut(duration: 0.5)) { routeShape = shape }
            }
        }
    }

    private func select(stopCode: String) {
        focus = .stop(stopCode)
        routeShape = []
        if detent == .large { detent = SheetSize.mid }
        guard let stop = transit.stops[stopCode] else { return }
        let target = cameraCenter(for: stop.coordinate, bearing: mapHeading, distance: 900)
        withAnimation(.easeInOut(duration: 1.1)) {
            camera = .camera(MapCamera(centerCoordinate: target, distance: 900, heading: mapHeading, pitch: 60))
        }
    }

    private func close() {
        focus = nil
        routeShape = []
        follow = true
    }

    private func followSelectedVehicle() {
        guard follow, let id = focusedVehicleID, let v = transit.vehicles[id] else { return }
        moveCamera(to: v, distance: min(max(mapDistance, 400), 4000), duration: 1.6)
    }

    /// Chase camera: looks along the bus' travel direction, bus kept above the sheet.
    private func moveCamera(to v: Vehicle, distance: Double, duration: Double) {
        guard let c = v.coordinate else { return }
        let heading = transit.heading(for: v) ?? mapHeading
        let target = cameraCenter(for: c, bearing: heading, distance: distance)
        withAnimation(.easeInOut(duration: duration)) {
            camera = .camera(MapCamera(centerCoordinate: target, distance: distance, heading: heading, pitch: 64))
        }
    }

    /// The sheet covers the lower part of the screen, so the camera looks a little
    /// ahead of the target: the target then sits in the visible upper half.
    private func cameraCenter(for c: CLLocationCoordinate2D, bearing: Double, distance: Double) -> CLLocationCoordinate2D {
        let shift = detent == SheetSize.peek ? 0.12 : 0.30
        return c.offset(meters: -distance * shift, bearing: bearing)
    }

    private func centerOnUserOnce(_ loc: CLLocation?) {
        guard !centeredOnUser, focus == nil, let loc else { return }
        centeredOnUser = true
        // Only jump to the user when they are in the Föli area.
        guard loc.coordinate.distance(to: .turku) < 40_000 else { return }
        let target = cameraCenter(for: loc.coordinate, bearing: 0, distance: 2600)
        withAnimation(.easeInOut(duration: 1.4)) {
            camera = .camera(MapCamera(centerCoordinate: target, distance: 2600, heading: 0, pitch: 58))
        }
    }
}
