import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
  override func didReceive(_ request: UNNotificationRequest, withContentHandler complete: @escaping (UNNotificationContent) -> Void) {
    guard let push = PushEnvelope(request.content.userInfo),
          let label = push.metadata[push.alert.kind],
          let content = request.content.mutableCopy() as? UNMutableNotificationContent else { return complete(request.content) }
    let alert = push.alert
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
    complete(content)
  }
}
