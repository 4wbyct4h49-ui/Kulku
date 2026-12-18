import SwiftUI

struct SheetContent: View {
    @Binding var focus: MapFocus?
    @Binding var follow: Bool
    @Binding var lineFilter: String?
    let onSelectVehicle: (String) -> Void
    let onSelectStop: (String) -> Void
    let onClose: () -> Void

    var body: some View {
        Group {
            switch focus {
            case .vehicle(let id):
                VehicleDetailView(vehicleID: id, follow: $follow,
                                  onSelectStop: onSelectStop, onClose: onClose)
                    .id(id)
            case .stop(let code):
                StopDetailView(stopCode: code, onSelectVehicle: onSelectVehicle, onClose: onClose)
                    .id(code)
            case nil:
                HomeView(lineFilter: $lineFilter, onSelectVehicle: onSelectVehicle, onSelectStop: onSelectStop)
            }
        }
        .transition(.opacity.combined(with: .move(edge: .bottom)))
        .animation(.spring(response: 0.45, dampingFraction: 0.85), value: focus)
    }
}
