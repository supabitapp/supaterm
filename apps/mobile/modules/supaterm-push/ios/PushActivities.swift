import ActivityKit
import UIKit
import WidgetKit

@MainActor
final class PushActivities {
  static let shared = PushActivities()
  private typealias Card = Activity<PushActivity>
  private var observer: (card: String, task: Task<Void, Never>)?

  private var current: Card? {
    Card.activities.first {
      $0.content.state.isCurrentFormat && $0.activityState == .active && ($0.content.staleDate ?? .distantFuture) > Date()
    }
  }

  private func publish(_ card: Card) {
    let channel = card.attributes.channel
    var changed = false
    for (id, record) in (try? ActivityRecord.all(channel: channel)) ?? [] {
      if card.activityState == .active {
        let state = card.content.state.updates?.first { $0.keyId == id }
        guard record.snapshot.state != state else { continue }
        let snapshot = WidgetSnapshot(channel: channel, state: state)
        try? ActivityRecord(recipient: record.recipient, snapshot: snapshot).save(id)
      } else {
        try? ActivityRecord.delete(id)
      }
      changed = true
    }
    if changed { WidgetCenter.shared.reloadTimelines(ofKind: WidgetSnapshot.kind) }
  }

  private func endEmpty(_ cardId: String) async {
    guard let card = Card.activities.first(where: { $0.id == cardId }),
          card.content.state.isStarting else { return }
    await card.end(nil, dismissalPolicy: .immediate)
    publish(card)
  }

  func finishPendingStarts() async {
    guard let card = current, card.content.state.isStarting else { return }
    let remaining = UIApplication.shared.backgroundTimeRemaining
    try? await Task.sleep(for: .seconds(min(10, max(0, remaining - 3))))
    if UIApplication.shared.applicationState == .background { await endEmpty(card.id) }
  }

  func endStale() async {
    let keep = current
    ActivityRecord.prune(keeping: keep?.attributes.channel)
    if let keep { publish(keep) }
    for card in Card.activities where card.id != keep?.id {
      await card.end(nil, dismissalPolicy: .immediate)
    }
  }

  private func prepareCard(_ id: String, channel: String) throws -> Card? {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return nil }
    let card = current
    guard card != nil || UIApplication.shared.applicationState == .active else { return nil }
    let attributes = card?.attributes ?? PushActivity(channel: channel)
    let recipient = try PushRecipient.lookup(id).forActivity(attributes.channel)
    let update = card?.content.state.updates?.first { $0.keyId == id }
    let snapshot = WidgetSnapshot(channel: attributes.channel, state: update)
    try ActivityRecord(recipient: recipient, snapshot: snapshot).save(id)
    if let card { return card }
    let content = ActivityContent(
      state: PushActivity.ContentState(updates: [], more: false), staleDate: Date().addingTimeInterval(90)
    )
    do {
      return try Card.request(attributes: attributes, content: content, pushType: .token)
    } catch {
      try? ActivityRecord.delete(id)
      throw error
    }
  }

  func start(_ id: String, channel: String) throws -> [String: String]? {
    guard let card = try prepareCard(id, channel: channel) else { return nil }
    if observer?.card != card.id {
      if card.content.state.isStarting {
        Task {
          try? await Task.sleep(for: .seconds(90))
          await endEmpty(card.id)
        }
      }
      observer?.task.cancel()
      let task = Task {
        let updates = Task {
          for await _ in card.contentUpdates {
            guard !Task.isCancelled else { return }
            publish(card)
          }
        }
        defer {
          updates.cancel()
          if observer?.card == card.id {
            observer = nil
            publish(card)
          }
        }
        var token = card.pushToken
        if token != nil { SupatermPushSubscriber.module?.sendEvent("onActivityToken", [:]) }
        for await next in card.pushTokenUpdates {
          guard !Task.isCancelled else { return }
          guard token != next else { continue }
          token = next
          SupatermPushSubscriber.module?.sendEvent("onActivityToken", [:])
        }
      }
      observer = (card.id, task)
    }
    var result = ["channel": card.attributes.channel]
    result["token"] = card.pushToken?.map { String(format: "%02x", $0) }.joined()
    return result
  }

  func end(_ id: String) async {
    guard let record = try? ActivityRecord.lookup(id) else { return }
    try? ActivityRecord.delete(id)
    WidgetCenter.shared.reloadTimelines(ofKind: WidgetSnapshot.kind)
    guard let card = current, card.attributes.channel == record.snapshot.channel else { return }
    if (try? ActivityRecord.all(channel: record.snapshot.channel).isEmpty) == true {
      observer?.task.cancel()
      observer = nil
      await card.end(nil, dismissalPolicy: .immediate)
    } else if let updates = card.content.state.updates, updates.contains(where: { $0.keyId == id }) {
      let state = PushActivity.ContentState(updates: updates.filter { $0.keyId != id }, more: card.content.state.more)
      await card.update(ActivityContent(state: state, staleDate: card.content.staleDate))
    }
  }
}
