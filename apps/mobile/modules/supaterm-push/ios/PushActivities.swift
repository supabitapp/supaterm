import ActivityKit
import UIKit

@MainActor
final class PushActivities {
  static let shared = PushActivities()
  private typealias Card = Activity<PushActivity>
  private static let startingLifetime: TimeInterval = 120
  private var observer: (card: String, task: Task<Void, Never>)?
  private var bound = Set<String>()

  private var current: Card? {
    Card.activities.first {
      $0.content.state.isCurrentFormat && ($0.activityState == .active || $0.activityState == .stale)
    }
  }

  private func forget(_ card: Card) {
    guard card.activityState != .active, card.activityState != .stale else { return }
    for (id, _) in (try? ActivityRecord.all(channel: card.attributes.channel)) ?? [] {
      try? ActivityRecord.delete(id)
    }
    bound.remove(card.id)
  }

  private func endEmpty(_ cardId: String) async {
    guard let card = Card.activities.first(where: { $0.id == cardId }),
          card.content.state.isStarting else { return }
    await card.end(nil, dismissalPolicy: .immediate)
    forget(card)
  }

  func finishPendingStarts() async {
    guard let card = current, card.content.state.isStarting, !bound.contains(card.id) else { return }
    let remaining = UIApplication.shared.backgroundTimeRemaining
    try? await Task.sleep(for: .seconds(min(10, max(0, remaining - 3))))
    if UIApplication.shared.applicationState == .background, !bound.contains(card.id) { await endEmpty(card.id) }
  }

  func endStale() async {
    let keep = current.flatMap { card in
      let stale = (card.content.staleDate ?? .distantFuture) <= Date()
      let shown = (card.content.state.updates ?? []).contains {
        ActivityRecord.open($0, channel: card.attributes.channel) != nil
      }
      return stale && !shown && !card.content.state.isStarting ? nil : card
    }
    ActivityRecord.prune(keeping: keep?.attributes.channel)
    for card in Card.activities where card.id != keep?.id {
      await card.end(nil, dismissalPolicy: .immediate)
      bound.remove(card.id)
    }
  }

  private func prepareCard(_ id: String, channel: String) throws -> Card? {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return nil }
    let card = current
    guard card != nil || UIApplication.shared.applicationState == .active else { return nil }
    let attributes = card?.attributes ?? PushActivity(channel: channel)
    let recipient = try PushRecipient.lookup(id).forActivity(attributes.channel)
    try ActivityRecord(recipient: recipient, channel: attributes.channel).save(id)
    if let card { return card }
    let content = ActivityContent(
      state: PushActivity.ContentState(updates: [], more: false),
      staleDate: Date().addingTimeInterval(Self.startingLifetime)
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
          try? await Task.sleep(for: .seconds(Self.startingLifetime))
          await endEmpty(card.id)
        }
      }
      observer?.task.cancel()
      let task = Task {
        defer {
          if observer?.card == card.id {
            observer = nil
            forget(card)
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

  func markBound(_ channel: String) {
    if let card = current, card.attributes.channel == channel { bound.insert(card.id) }
  }

  func relabel(_ id: String, recipient: PushRecipient) async {
    guard let record = try? ActivityRecord.lookup(id) else { return }
    try? ActivityRecord(recipient: recipient.forActivity(record.channel), channel: record.channel).save(id)
    guard let card = current, card.attributes.channel == record.channel else { return }
    await card.update(card.content)
  }

  func end(_ id: String) async {
    guard let record = try? ActivityRecord.lookup(id) else { return }
    try? ActivityRecord.delete(id)
    guard let card = current, card.attributes.channel == record.channel else { return }
    if (try? ActivityRecord.all(channel: record.channel).isEmpty) == true {
      observer?.task.cancel()
      observer = nil
      bound.remove(card.id)
      await card.end(nil, dismissalPolicy: .immediate)
    } else if let updates = card.content.state.updates, updates.contains(where: { $0.keyId == id }) {
      let state = PushActivity.ContentState(updates: updates.filter { $0.keyId != id }, more: card.content.state.more)
      await card.update(ActivityContent(state: state, staleDate: card.content.staleDate))
    }
  }
}
