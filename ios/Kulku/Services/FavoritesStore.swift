import Foundation
import Observation

@MainActor
@Observable
final class FavoritesStore {
    private(set) var items: [Favorite] = []
    private let key = "favorites.v1"

    init() {
        if let data = UserDefaults.standard.data(forKey: key),
           let saved = try? JSONDecoder().decode([Favorite].self, from: data) {
            items = saved
        }
    }

    func add(_ fav: Favorite) {
        guard !contains(line: fav.line, stopCode: fav.stopCode, headsign: fav.headsign) else { return }
        items.append(fav)
        save()
    }

    func update(_ fav: Favorite) {
        guard let i = items.firstIndex(where: { $0.id == fav.id }) else { return }
        items[i] = fav
        save()
    }

    func remove(_ id: UUID) {
        items.removeAll { $0.id == id }
        Notifier.cancel(id)
        save()
    }

    func move(from: IndexSet, to: Int) {
        items.move(fromOffsets: from, toOffset: to)
        save()
    }

    func contains(line: String, stopCode: String, headsign: String?) -> Bool {
        favorite(line: line, stopCode: stopCode, headsign: headsign) != nil
    }

    func favorite(line: String, stopCode: String, headsign: String?) -> Favorite? {
        items.first {
            $0.stopCode == stopCode
                && $0.line.caseInsensitiveCompare(line) == .orderedSame
                && ($0.headsign ?? "") == (headsign ?? "")
        }
    }

    var stopCodes: Set<String> { Set(items.map(\.stopCode)) }

    private func save() {
        if let data = try? JSONEncoder().encode(items) {
            UserDefaults.standard.set(data, forKey: key)
        }
    }
}
