import ExpoModulesCore
import UserNotifications

public final class SupatermPushSubscriber: ExpoAppDelegateSubscriber, UNUserNotificationCenterDelegate {
  static weak var module: SupatermPushModule?
  static var pending: Promise?
  static var tap: [String: String]?

  public func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    if Bundle.main.infoDictionary?["SupatermPushKeychainGroup"] != nil {
      UNUserNotificationCenter.current().delegate = self
    }
    return true
  }

  public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
    let token = deviceToken.map { String(format: "%02x", $0) }.joined()
    if let pending = Self.pending {
      pending.resolve(token)
      Self.pending = nil
    } else {
      Self.module?.sendEvent("onToken", ["token": token])
    }
  }

  public func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
    Self.pending?.reject("ERR_PUSH", "Registration failed")
    Self.pending = nil
  }

  public func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                          fetchCompletionHandler completion: @escaping (UIBackgroundFetchResult) -> Void) {
    guard let challenge = userInfo["challenge"] as? String else { return completion(.noData) }
    Self.module?.sendEvent("onChallenge", ["challenge": challenge])
    completion(.newData)
  }

  public func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                     withCompletionHandler completion: @escaping (UNNotificationPresentationOptions) -> Void) {
    completion([.banner, .sound])
  }

  public func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                     withCompletionHandler completion: @escaping () -> Void) {
    defer { completion() }
    guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
          let push = PushEnvelope(response.notification.request.content.userInfo, purpose: .tap),
          let environment = push.metadata["environmentId"], let thread = push.alert.threadId else { return }
    DispatchQueue.main.async {
      Self.tap = ["environmentId": environment, "threadId": thread]
      Self.module?.sendEvent("onTap", [:])
    }
  }
}

public final class SupatermPushModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SupatermPush")
    Events("onChallenge", "onToken", "onTap")
    AsyncFunction("takeTap") { () -> [String: String]? in
      defer { SupatermPushSubscriber.tap = nil }
      return SupatermPushSubscriber.tap
    }.runOnQueue(.main)
    OnCreate { SupatermPushSubscriber.module = self }

    AsyncFunction("token") { (promise: Promise) in
      UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
        DispatchQueue.main.async {
          guard granted else { return promise.reject("ERR_PERMISSION", "Notifications disabled") }
          SupatermPushSubscriber.pending?.reject("ERR_PUSH", "Registration superseded")
          SupatermPushSubscriber.pending = promise
          UIApplication.shared.registerForRemoteNotifications()
        }
      }
    }
    AsyncFunction("saveKey") { (id: String, encoded: String, metadata: String) in
      guard let key = Data(pushEncoded: encoded), key.count == 32 else { throw CocoaError(.coderInvalidValue) }
      let labels = try JSONDecoder().decode([String: String].self, from: Data(metadata.utf8))
      try PushRecipient(key: key, metadata: labels).save(id)
    }
    AsyncFunction("forgetKey") { (id: String) in try PushRecipient.delete(id) }
  }
}
