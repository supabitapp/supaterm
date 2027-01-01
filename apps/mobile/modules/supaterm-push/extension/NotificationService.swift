import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
  override func didReceive(_ request: UNNotificationRequest, withContentHandler complete: @escaping (UNNotificationContent) -> Void) {
    do {
      complete(try render(request.content))
    } catch {
      PushDiagnostics.record(error as? PushFailure ?? .content)
      complete(request.content)
    }
  }

  override func serviceExtensionTimeWillExpire() {
    PushDiagnostics.record(.timeout)
  }

  private func render(_ original: UNNotificationContent) throws -> UNNotificationContent {
    let push = try PushEnvelope(opening: original.userInfo)
    guard let label = push.metadata[push.alert.kind] else { throw PushFailure.label }
    guard let content = original.mutableCopy() as? UNMutableNotificationContent else { throw PushFailure.content }
    let alert = push.alert
    if original.sound != nil {
      let completed = alert.kind == "completed" || alert.kind == "test" ||
        (alert.items?.allSatisfy { $0.kind == "completed" } == true && alert.count == alert.items?.count)
      let file = completed ? "glass_completion.wav" : "glass_input.wav"
      content.sound = UNNotificationSound(named: UNNotificationSoundName(rawValue: file))
    }
    if let environment = push.metadata["environmentId"] {
      let thread = alert.kind == "batch" ? nil : alert.threadId
      content.threadIdentifier = [environment, thread].compactMap { $0 }.joined(separator: "/")
    }
    if let items = alert.items {
      let count = alert.count ?? items.count
      content.title = push.metadata["batch\(count)"] ?? label
      content.body = items.map { item in
        [push.metadata["short_" + item.kind] ?? push.metadata[item.kind], item.thread].compactMap { $0 }.joined(separator: " · ")
      }.joined(separator: "\n")
    } else {
      content.title = alert.thread ?? "Supaterm"
      content.body = [label, alert.project, alert.model].compactMap { $0 }.joined(separator: " · ")
    }
    return content
  }
}
