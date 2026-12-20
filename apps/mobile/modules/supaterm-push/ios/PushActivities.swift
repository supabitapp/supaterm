import ActivityKit
import UIKit

@MainActor
final class PushActivities {
  static let shared = PushActivities()
  private typealias Card = Activity<PushActivity>
  private static let startingLifetime: TimeInterval = 120
  private var observer: (card: String, task: Task<Void, Never>)?
  private var boundCard: String?
  private var previews: [String: ActivitySnapshot] = [:]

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
    if boundCard == card.id { boundCard = nil }
  }

  func resetPreviews() {
    previews.removeAll()
    if let card = current { clearPreviews(card) }
  }

  private func clearPreviews(_ card: Card) {
    for (id, record) in (try? ActivityRecord.all(channel: card.attributes.channel)) ?? [] where record.preview != nil {
      if record.previewOnly {
        try? ActivityRecord.delete(id)
      } else {
        var cleared = record
        cleared.preview = nil
        try? cleared.save(id)
      }
    }
  }

  private func endEmpty(_ cardId: String) async {
    guard let card = Card.activities.first(where: { $0.id == cardId }),
          card.content.state.isStarting else { return }
    await card.end(nil, dismissalPolicy: .immediate)
    forget(card)
  }

  func finishPendingStarts() async {
    guard let card = current, card.content.state.isStarting, boundCard != card.id else { return }
    let remaining = UIApplication.shared.backgroundTimeRemaining
    try? await Task.sleep(for: .seconds(min(10, max(0, remaining - 3))))
    if UIApplication.shared.applicationState == .background, boundCard != card.id { await endEmpty(card.id) }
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
    if let keep, let until = keep.attributes.previewUntil, until <= Date() { clearPreviews(keep) }
    for card in Card.activities where card.id != keep?.id {
      await card.end(nil, dismissalPolicy: .immediate)
    }
  }

  private func saveRecord(_ id: String, attributes: PushActivity, preview: ActivitySnapshot?, previewOnly: Bool = false) throws {
    let recipient = try PushRecipient.lookup(id).forActivity(attributes.channel)
    try ActivityRecord(recipient: recipient, channel: attributes.channel, preview: preview, previewOnly: previewOnly).save(id)
  }

  private func refreshPreview(_ card: Card) async {
    guard card.content.state.isStarting, card.pushToken == nil, boundCard != card.id else { return }
    await card.update(card.content)
  }

  func setPreview(_ id: String, preview text: String?) async throws {
    let preview = try text.map { try JSONDecoder().decode(ActivitySnapshot.self, from: Data($0.utf8)) }
    previews[id] = preview
    guard let card = current, let until = card.attributes.previewUntil, until > Date() else { return }
    let received = card.content.state.updates?.contains(where: { $0.keyId == id }) == true
    let pending = received ? nil : preview
    if var record = try? ActivityRecord.lookup(id), record.channel == card.attributes.channel {
      guard record.preview != pending else { return }
      if pending == nil && record.previewOnly {
        try ActivityRecord.delete(id)
      } else {
        record.preview = pending
        try record.save(id)
      }
    } else if let pending {
      try saveRecord(id, attributes: card.attributes, preview: pending, previewOnly: true)
    } else {
      return
    }
    await refreshPreview(card)
  }

  private func prepareCard(_ id: String, channel: String) throws -> Card? {
    guard ActivityAuthorizationInfo().areActivitiesEnabled else { return nil }
    let card = current
    guard card != nil || UIApplication.shared.applicationState == .active else { return nil }
    let attributes = card?.attributes ?? PushActivity(channel: channel, previewUntil: Date().addingTimeInterval(Self.startingLifetime))
    let received = card?.content.state.updates?.contains(where: { $0.keyId == id }) == true
    let pending = !received && (attributes.previewUntil ?? .distantPast) > Date()
    try saveRecord(id, attributes: attributes, preview: pending ? previews[id] : nil)
    if let card { return card }
    for (other, preview) in previews where other != id {
      try? saveRecord(other, attributes: attributes, preview: preview, previewOnly: true)
    }
    let content = ActivityContent<PushActivity.ContentState>(state: .starting, staleDate: attributes.previewUntil)
    do {
      return try Card.request(attributes: attributes, content: content, pushType: .token)
    } catch {
      for (key, _) in (try? ActivityRecord.all(channel: channel)) ?? [] { try? ActivityRecord.delete(key) }
      throw error
    }
  }

  func start(_ id: String, channel: String) throws -> [String: String]? {
    guard let card = try prepareCard(id, channel: channel) else { return nil }
    if observer?.card != card.id {
      if card.content.state.isStarting {
        Task {
          try? await Task.sleep(for: .seconds(Self.startingLifetime))
          clearPreviews(card)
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
    if let card = current, card.attributes.channel == channel { boundCard = card.id }
  }

  func relabel(_ id: String, recipient: PushRecipient) async {
    guard var record = try? ActivityRecord.lookup(id) else { return }
    record.recipient = recipient.forActivity(record.channel)
    try? record.save(id)
    guard let card = current, card.attributes.channel == record.channel else { return }
    if card.content.state.isStarting {
      await refreshPreview(card)
    } else {
      await card.update(card.content)
    }
  }

  func end(_ id: String) async {
    previews[id] = nil
    guard let record = try? ActivityRecord.lookup(id) else { return }
    try? ActivityRecord.delete(id)
    guard let card = current, card.attributes.channel == record.channel else { return }
    if (try? ActivityRecord.all(channel: record.channel).allSatisfy({ $0.record.previewOnly })) == true {
      observer?.task.cancel()
      observer = nil
      boundCard = nil
      await card.end(nil, dismissalPolicy: .immediate)
      forget(card)
    } else if let updates = card.content.state.updates, updates.contains(where: { $0.keyId == id }) {
      let state = PushActivity.ContentState(updates: updates.filter { $0.keyId != id }, more: card.content.state.more)
      await card.update(ActivityContent(state: state, staleDate: card.content.staleDate))
    } else if record.preview != nil {
      await refreshPreview(card)
    }
  }
}
