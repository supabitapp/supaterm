import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
  override func didReceive(_ request: UNNotificationRequest, withContentHandler complete: @escaping (UNNotificationContent) -> Void) {
    do {
      complete(try PushDelivery(request.content.userInfo).render(request.content))
    } catch {
      PushDiagnostics.record(error as? PushFailure ?? .content)
      complete(request.content)
    }
  }

  override func serviceExtensionTimeWillExpire() {
    PushDiagnostics.record(.timeout)
  }
}
