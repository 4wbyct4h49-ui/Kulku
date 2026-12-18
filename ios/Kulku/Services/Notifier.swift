import Foundation
import UserNotifications

/// "Lähde nyt" reminders for favourites that have reminders switched on.
@MainActor
enum Notifier {
    private static var scheduled: [UUID: Date] = [:]

    static func requestAuthorization() {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    static func schedule(for fav: Favorite, plan: TripPlan, now: Date) {
        let fireIn = plan.leaveAt.timeIntervalSince(now)
        guard fav.notify, fireIn > 5 else { return }
        if let previous = scheduled[fav.id], abs(previous.timeIntervalSince(plan.leaveAt)) < 20 { return }
        scheduled[fav.id] = plan.leaveAt

        let content = UNMutableNotificationContent()
        content.title = "Lähde nyt · linja \(fav.line)"
        var body = "\(fav.stopName): bussi lähtee klo \(Fmt.clock(plan.visit.expected))"
        if abs(plan.visit.delay) >= 60 { body += " (\(Fmt.delay(plan.visit.delay)))" }
        if let w = plan.walk { body += ". Kävely \(Fmt.duration(w.seconds))." }
        content.body = body
        content.sound = .default

        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: fireIn, repeats: false)
        let request = UNNotificationRequest(identifier: fav.id.uuidString, content: content, trigger: trigger)
        UNUserNotificationCenter.current().add(request)
    }

    static func cancel(_ id: UUID) {
        scheduled[id] = nil
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [id.uuidString])
    }
}
