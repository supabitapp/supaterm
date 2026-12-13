import ActivityKit
import UIKit

@MainActor
final class PushActivities {
  static let shared = PushActivities()
  private typealias Card = Activity<PushActivity>
  private var observers: [String: (card: String, task: Task<Void, Never>)] = [:]

  private func cards(_ id: String) -> [Card] {
    Card.activities.filter { $0.attributes.keyId == id }
  }

  func endStale() async {
    for card in Card.activities where card.activityState == .stale || (card.content.staleDate ?? .distantFuture) <= Date() {
      let id = card.attributes.keyId
      if observers[id]?.card == card.id { observers.removeValue(forKey: id)?.task.cancel() }
      await card.end(nil, dismissalPolicy: .immediate)
    }
  }

  func start(_ id: String, channel: String) throws -> [String: String]? {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return nil }
    let card: Card
    if let current = cards(id).first(where: {
      $0.activityState == .active && ($0.content.staleDate ?? .distantFuture) > Date()
    }) {
      card = current
    } else {
      guard UIApplication.shared.applicationState == .active else { return nil }
      let content = ActivityContent(state: PushActivity.ContentState(eventId: "", ciphertext: ""),
                                    staleDate: Date().addingTimeInterval(90))
      card = try Card.request(attributes: PushActivity(keyId: id, channel: channel), content: content, pushType: .token)
    }
    if observers[id]?.card != card.id {
      Task {
        try? await Task.sleep(for: .seconds(90))
        if card.pushToken == nil { await card.end(nil, dismissalPolicy: .immediate) }
      }
      observers[id]?.task.cancel()
      let task = Task {
        for await _ in card.pushTokenUpdates {
          guard !Task.isCancelled else { return }
          SupatermPushSubscriber.module?.sendEvent("onActivityToken", ["keyId": id])
        }
      }
      observers[id] = (card.id, task)
    }
    var result = ["channel": card.attributes.channel]
    result["token"] = card.pushToken?.map { String(format: "%02x", $0) }.joined()
    return result
  }

  func end(_ id: String) async {
    observers.removeValue(forKey: id)?.task.cancel()
    for card in cards(id) { await card.end(nil, dismissalPolicy: .immediate) }
  }
}
