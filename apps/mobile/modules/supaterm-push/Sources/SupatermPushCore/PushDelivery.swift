import Foundation
import UserNotifications

/// The alerts carried by one push. Completions from several hosts can share it.
struct PushDelivery {
  private static let shownKey = "shownEvents"
  private static let lineLimit = 4
  let payloads: [PushEnvelope.Payload]
  /// Environments by event ID, recorded when a shared push is displayed.
  private let shown: [String: String]?

  enum Route: Equatable {
    case thread(environment: String, id: String, isSummary: Bool)
    case missingKey(String)
  }

  init(_ info: [AnyHashable: Any]) {
    let shown = info[Self.shownKey] as? [String: String]
    let first = PushEnvelope.Payload(info, purpose: .tap)
    var payloads = [first].compactMap { $0 }
    if first?.isCompletion != false, let text = info["moreCompletions"] as? String,
       let more = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [Any] {
      payloads += more.compactMap { entry in
        (entry as? [String: Any]).flatMap { PushEnvelope.Payload($0, purpose: .tap) }
      }.filter(\.isCompletion)
    }
    self.payloads = payloads.filter { shown == nil || shown?[$0.eventId] != nil }
    self.shown = shown
  }

  func events(from environment: String) -> [String] {
    shown?.filter { $0.value == environment }.map(\.key) ?? []
  }

  func route(recovered: PushRecipient? = nil, lookup: (String) throws -> PushRecipient = PushRecipient.lookup) -> Route? {
    var missing: String?
    for payload in payloads {
      guard let recipient = recovered ?? (try? lookup(payload.keyId)) else {
        missing = missing ?? payload.keyId
        continue
      }
      guard let push = try? PushEnvelope(opening: payload, purpose: .tap, recipient: recipient),
            let environment = push.metadata["environmentId"], let thread = push.alert.threadId else { continue }
      return .thread(environment: environment, id: thread, isSummary: payloads.count > 1 || push.alert.kind == "batch")
    }
    return missing.map(Route.missingKey)
  }

  func render(_ original: UNNotificationContent,
              lookup: (String) throws -> PushRecipient = PushRecipient.lookup) throws -> UNNotificationContent {
    let pushes = try open(lookup)
    let push = pushes[0]
    let alert = push.alert
    let isShared = pushes.count > 1
    guard let label = push.metadata[isShared ? "batch" : alert.kind] else { throw PushFailure.label }
    guard let content = original.mutableCopy() as? UNMutableNotificationContent else { throw PushFailure.content }
    if original.sound != nil {
      let completed = push.payload.isCompletion || alert.kind == "completed" || alert.kind == "test" ||
        (alert.items?.allSatisfy { $0.kind == "completed" } == true && alert.count == alert.items?.count)
      let file = completed ? "glass_completion.wav" : "glass_input.wav"
      content.sound = UNNotificationSound(named: UNNotificationSoundName(rawValue: file))
    }
    let environments = Set(pushes.compactMap { $0.metadata["environmentId"] })
    if environments.count == 1, let environment = environments.first {
      let thread = isShared || alert.kind == "batch" ? nil : alert.threadId
      content.threadIdentifier = [environment, thread].compactMap { $0 }.joined(separator: "/")
    }
    if payloads.count > 1 {
      content.userInfo[Self.shownKey] = pushes.reduce(into: [String: String]()) {
        $0[$1.payload.eventId] = $1.metadata["environmentId"] ?? ""
      }
    }
    if isShared || alert.items != nil {
      let count = pushes.reduce(0) { $0 + ($1.alert.count ?? $1.alert.items?.count ?? 1) }
      content.title = push.metadata["batch\(count)"] ?? label
      content.body = pushes.flatMap(\.summaryLines).prefix(Self.lineLimit).joined(separator: "\n")
    } else {
      content.title = alert.thread ?? "Supaterm"
      content.body = [label, alert.project, alert.model].compactMap { $0 }.joined(separator: " · ")
    }
    return content
  }

  /// Opens every entry it can. Throws only when none can be shown.
  private func open(_ lookup: (String) throws -> PushRecipient) throws -> [PushEnvelope] {
    var failure: Error = PushFailure.payload
    var pushes: [PushEnvelope] = []
    for payload in payloads {
      do {
        pushes.append(try PushEnvelope(opening: payload, purpose: .display, lookup: lookup))
      } catch {
        failure = error
      }
    }
    if pushes.isEmpty { throw failure }
    return pushes
  }
}

private extension PushEnvelope {
  var summaryLines: [String] {
    let rows = alert.items?.map { ($0.kind, $0.thread) } ?? [(alert.kind, alert.thread ?? "Supaterm")]
    return rows.map { kind, thread in
      [metadata["short_" + kind] ?? metadata[kind], thread].compactMap { $0 }.joined(separator: " · ")
    }
  }
}

/// Read events, kept so a shared alert stays until every host has cleared its part.
struct ReadEvents {
  /// Outlasts any alert still on its way when its clear arrives.
  private static let retention: TimeInterval = 86_400
  private(set) var dates: [String: Date]

  init(saved: [String: Any]? = nil) {
    dates = saved as? [String: Date] ?? [:]
  }

  mutating func note(_ events: [String], at now: Date = Date()) {
    for event in events { dates[event] = now }
  }

  mutating func prune(keeping delivered: [[AnyHashable: Any]], at now: Date = Date()) {
    let listed = Set(delivered.flatMap { PushDelivery($0).payloads.map(\.eventId) })
    dates = dates.filter { listed.contains($0.key) || now.timeIntervalSince($0.value) < Self.retention }
  }

  func covers(_ info: [AnyHashable: Any]) -> Bool {
    let payloads = PushDelivery(info).payloads
    return !payloads.isEmpty && payloads.allSatisfy { dates[$0.eventId] != nil }
  }
}
