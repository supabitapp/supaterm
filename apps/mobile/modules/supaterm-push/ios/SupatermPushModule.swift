import ExpoModulesCore
import UserNotifications
import ActivityKit

public final class SupatermPushSubscriber: ExpoAppDelegateSubscriber, UNUserNotificationCenterDelegate {
  static weak var module: SupatermPushModule?
  static var pending: Promise?
  static var visibleThreads: [[String]: Int] = [:]
  static var tap: [String: String]?

  public func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    if Bundle.main.infoDictionary?["SupatermPushKeychainGroup"] != nil {
      UNUserNotificationCenter.current().delegate = self
    }
    return true
  }

  public func applicationDidEnterBackground(_ application: UIApplication) {
    Task { await PushActivities.shared.finishPendingStarts() }
  }

  public func applicationDidBecomeActive(_ application: UIApplication) {
    Task { await PushActivities.shared.endStale() }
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
    let push = PushEnvelope(notification.request.content.userInfo, purpose: .tap)
    DispatchQueue.main.async {
      if UIApplication.shared.applicationState == .active,
         let environment = push?.metadata["environmentId"], let thread = push?.alert.threadId,
         Self.visibleThreads[[environment, thread]] != nil {
        completion([])
      } else {
        completion([.banner, .sound])
      }
    }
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
    Events("onChallenge", "onToken", "onTap", "onActivityToken")
    AsyncFunction("startActivity") { (id: String, channel: String) async throws -> [String: String]? in
      try await PushActivities.shared.start(id, channel: channel)
    }
    AsyncFunction("setActivity") { (id: String, channel: String?) async in
      if channel == nil { await PushActivities.shared.end(id) }
    }
    AsyncFunction("takeTap") { () -> [String: String]? in
      defer { SupatermPushSubscriber.tap = nil }
      return SupatermPushSubscriber.tap
    }.runOnQueue(.main)
    OnCreate { SupatermPushSubscriber.module = self }
    OnDestroy {
      DispatchQueue.main.async { SupatermPushSubscriber.visibleThreads.removeAll() }
    }

    Function("setThreadVisible") { (environment: String, thread: String, visible: Bool) in
      DispatchQueue.main.async {
        let key = [environment, thread]
        let count = (SupatermPushSubscriber.visibleThreads[key] ?? 0) + (visible ? 1 : -1)
        SupatermPushSubscriber.visibleThreads[key] = count > 0 ? count : nil
      }
    }
    AsyncFunction("activitiesAllowed") { ActivityAuthorizationInfo().areActivitiesEnabled }
    AsyncFunction("notificationsAllowed") { () async -> Bool in
      let settings = await UNUserNotificationCenter.current().notificationSettings()
      return [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus)
    }
    AsyncFunction("requestPermission") { () async throws -> Bool in
      try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
    }
    AsyncFunction("token") { (promise: Promise) in
      SupatermPushSubscriber.pending?.reject("ERR_PUSH", "Registration superseded")
      SupatermPushSubscriber.pending = promise
      UIApplication.shared.registerForRemoteNotifications()
    }.runOnQueue(.main)
    AsyncFunction("saveKey") { (id: String, encoded: String, metadata: String) in
      guard let key = Data(pushEncoded: encoded), key.count == 32 else { throw CocoaError(.coderInvalidValue) }
      let labels = try JSONDecoder().decode([String: String].self, from: Data(metadata.utf8))
      try PushRecipient(key: key, metadata: labels).save(id)
    }
    AsyncFunction("forgetKey") { (id: String) async throws in
      try PushRecipient.delete(id)
      await PushActivities.shared.end(id)
    }
  }
}
