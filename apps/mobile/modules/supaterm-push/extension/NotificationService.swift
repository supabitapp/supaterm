import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
  override func didReceive(_ request: UNNotificationRequest, withContentHandler complete: @escaping (UNNotificationContent) -> Void) {
    guard let push = PushEnvelope(request.content.userInfo),
          let label = push.metadata[push.alert.kind],
          let content = request.content.mutableCopy() as? UNMutableNotificationContent,
          push.claim() else { return complete(request.content) }
    content.title = push.alert.thread ?? "Supaterm"
    content.body = [label, push.alert.project, push.alert.model].compactMap { $0 }.joined(separator: " · ")
    complete(content)
  }
}
