import SwiftUI

@main
struct KulkuApp: App {
    @State private var transit = TransitStore()
    @State private var favorites = FavoritesStore()
    @State private var location = LocationManager()
    @State private var walk = WalkPlanner()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(transit)
                .environment(favorites)
                .environment(location)
                .environment(walk)
                .preferredColorScheme(.dark)
                .tint(Theme.accent)
                .task {
                    location.start()
                    await transit.run()
                }
        }
    }
}
