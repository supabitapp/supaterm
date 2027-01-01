import ExpoModulesCore
import ActivityKit
import UserNotifications

private actor DeliveredAlerts {
  static let shared = DeliveredAlerts()
  private static let key = "SupatermPush.readEvents"
  private let center = UNUserNotificationCenter.current()

  func dismiss(_ events: [String]) async {
    note(events)
    await removeRead()
  }

  func clear(_ environment: String) async {
    note(await center.deliveredNotifications().flatMap {
      PushDelivery($0.request.content.userInfo).events(from: environment)
    })
    await removeRead { $0.threadIdentifier == environment || $0.threadIdentifier.hasPrefix(environment + "/") }
  }

  func clear(_ environment: String, thread: String) async {
    await removeRead { $0.threadIdentifier == "\(environment)/\(thread)" }
  }

  private func note(_ events: [String]) {
    var read = ReadEvents(saved: UserDefaults.standard.dictionary(forKey: Self.key))
    read.note(events)
    UserDefaults.standard.set(read.dates, forKey: Self.key)
  }

  private func removeRead(or matches: (UNNotificationContent) -> Bool = { _ in false }) async {
    let delivered = await center.deliveredNotifications().map(\.request)
    var read = ReadEvents(saved: UserDefaults.standard.dictionary(forKey: Self.key))
    read.prune(keeping: delivered.map(\.content.userInfo))
    UserDefaults.standard.set(read.dates, forKey: Self.key)
    let ids = delivered.filter { matches($0.content) || read.covers($0.content.userInfo) }.map(\.identifier)
    guard !ids.isEmpty else { return }
    center.removeDeliveredNotifications(withIdentifiers: ids)
    // Removal is queued without a callback. Reading the list again keeps a background launch alive until it lands.
    _ = await center.deliveredNotifications()
  }
}

public final class SupatermPushSubscriber: ExpoAppDelegateSubscriber {
  static weak var module: SupatermPushModule?
  static var visibleThreads: [[String]: Int] = [:]

  public func applicationDidEnterBackground(_ application: UIApplication) {
    Task { await PushActivities.shared.finishPendingStarts() }
  }

  public func applicationDidBecomeActive(_ application: UIApplication) {
    Task { await PushActivities.shared.endStale() }
    // A clear can arrive before the alert it names.
    Task { await DeliveredAlerts.shared.dismiss([]) }
  }

  public func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                          fetchCompletionHandler completion: @escaping (UIBackgroundFetchResult) -> Void) {
    if let challenge = userInfo["challenge"] as? String {
      Self.module?.sendEvent("onChallenge", ["challenge": challenge])
      return completion(.newData)
    }
    guard let events = PushEnvelope(userInfo, purpose: .clear)?.alert.events else { return completion(.noData) }
    Task {
      await DeliveredAlerts.shared.dismiss(events)
      completion(.newData)
    }
  }
}

public final class SupatermPushModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SupatermPush")
    Events("onChallenge", "onActivityToken")
    Constant("supportsCompletionSummaries") { true }
    AsyncFunction("configurePushDiagnostics") { (enabled: Bool) throws in
      try PushDiagnostics.configure(enabled)
    }
    AsyncFunction("clearPushDiagnostics") { () throws in
      try PushDiagnostics.clear()
    }
    AsyncFunction("pushDiagnostics") { () throws -> [[String: Any]] in
      try PushDiagnostics.entries().map { ["at": $0.at.timeIntervalSince1970 * 1000, "reason": $0.reason.rawValue] }
    }
    AsyncFunction("setActivityPreview") { (id: String, preview: String?) async throws in
      try await PushActivities.shared.setPreview(id, preview: preview)
    }
    AsyncFunction("startActivity") { (id: String, channel: String) async throws -> [String: String]? in
      try await PushActivities.shared.start(id, channel: channel)
    }
    AsyncFunction("setActivity") { (id: String, channel: String?) async in
      if channel == nil { await PushActivities.shared.end(id) }
    }
    AsyncFunction("activityBound") { (channel: String) async in
      await PushActivities.shared.markBound(channel)
    }
    AsyncFunction("alertRoute") { (info: [String: Any], recovered: [String: String]?) async -> [String: Any]? in
      var recipient: PushRecipient?
      if let recovered {
        guard let encoded = recovered["key"], let key = Data(pushEncoded: encoded), key.count == 32,
              let environment = recovered["environmentId"] else { return nil }
        recipient = PushRecipient(key: key, metadata: ["environmentId": environment])
      }
      switch PushDelivery(info).route(recovered: recipient) {
      case .none: return nil
      case let .missingKey(id): return ["keyId": id]
      case let .thread(environment, thread, isSummary):
        let shown = await MainActor.run { SupatermPushSubscriber.visibleThreads[[environment, thread]] != nil }
        return ["environmentId": environment, "threadId": thread, "visible": !isSummary && shown]
      }
    }
    OnCreate { SupatermPushSubscriber.module = self }
    OnDestroy {
      DispatchQueue.main.async {
        SupatermPushSubscriber.visibleThreads.removeAll()
        PushActivities.shared.resetPreviews()
      }
    }

    Function("setThreadVisible") { (environment: String, thread: String, visible: Bool) in
      DispatchQueue.main.async {
        let key = [environment, thread]
        let count = (SupatermPushSubscriber.visibleThreads[key] ?? 0) + (visible ? 1 : -1)
        SupatermPushSubscriber.visibleThreads[key] = count > 0 ? count : nil
      }
      guard visible else { return }
      Task { await DeliveredAlerts.shared.clear(environment, thread: thread) }
    }
    AsyncFunction("activitiesAllowed") { ActivityAuthorizationInfo().areActivitiesEnabled }
    AsyncFunction("saveKey") { (id: String, encoded: String, metadata: String) async throws in
      guard let key = Data(pushEncoded: encoded), key.count == 32 else { throw CocoaError(.coderInvalidValue) }
      let labels = try JSONDecoder().decode([String: String].self, from: Data(metadata.utf8))
      let recipient = PushRecipient(key: key, metadata: labels)
      try recipient.save(id)
      await PushActivities.shared.relabel(id, recipient: recipient)
    }
    AsyncFunction("forgetKey") { (id: String) async throws in
      try PushRecipient.delete(id)
      await PushActivities.shared.end(id)
    }
    AsyncFunction("clearAlerts") { (environment: String) async in
      await DeliveredAlerts.shared.clear(environment)
    }
    AsyncFunction("dismissAlerts") { (_: String, events: [String]) async in
      await DeliveredAlerts.shared.dismiss(events)
    }
  }
}
