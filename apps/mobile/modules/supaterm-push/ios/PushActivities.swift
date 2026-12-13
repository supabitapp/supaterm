import ActivityKit
import UIKit
import WidgetKit

@MainActor
final class PushActivities {
  static let shared = PushActivities()
  private typealias Card = Activity<PushActivity>
  private var observers: [String: (card: String, task: Task<Void, Never>)] = [:]

  private func publish(_ card: Card) {
    let id = card.attributes.keyId
    let snapshot = WidgetSnapshot(channel: card.attributes.channel, state: card.content.state)
    if card.activityState == .active && !snapshot.state.ciphertext.isEmpty {
      if (try? WidgetSnapshot.lookup(id))?.state == snapshot.state { return }
      try? snapshot.save(id)
    } else {
      try? WidgetSnapshot.delete(id)
    }
    WidgetCenter.shared.reloadTimelines(ofKind: WidgetSnapshot.kind)
  }

  private func cards(_ id: String) -> [Card] {
    Card.activities.filter { $0.attributes.keyId == id }
  }

  func endStale() async {
    for card in Card.activities {
      if card.activityState == .active && (card.content.staleDate ?? .distantFuture) > Date() {
        publish(card)
        continue
      }
      let id = card.attributes.keyId
      if observers[id]?.card == card.id { observers.removeValue(forKey: id)?.task.cancel() }
      await card.end(nil, dismissalPolicy: .immediate)
      if observers[id] == nil { publish(card) }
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
        if card.content.state.ciphertext.isEmpty { await card.end(nil, dismissalPolicy: .immediate) }
      }
      observers[id]?.task.cancel()
      let task = Task {
        let updates = Task {
          for await _ in card.contentUpdates {
            guard !Task.isCancelled else { return }
            publish(card)
          }
        }
        defer {
          updates.cancel()
          if observers[id]?.card == card.id {
            observers.removeValue(forKey: id)
            publish(card)
          }
        }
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
    try? WidgetSnapshot.delete(id)
    WidgetCenter.shared.reloadTimelines(ofKind: WidgetSnapshot.kind)
    for card in cards(id) { await card.end(nil, dismissalPolicy: .immediate) }
  }
}
