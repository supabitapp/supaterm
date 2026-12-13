import ExpoModulesCore
import ActivityKit

public final class SupatermPushSubscriber: ExpoAppDelegateSubscriber {
  static weak var module: SupatermPushModule?
  static var visibleThreads: [[String]: Int] = [:]

  public func applicationDidEnterBackground(_ application: UIApplication) {
    Task { await PushActivities.shared.finishPendingStarts() }
  }

  public func applicationDidBecomeActive(_ application: UIApplication) {
    Task { await PushActivities.shared.endStale() }
  }

  public func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
                          fetchCompletionHandler completion: @escaping (UIBackgroundFetchResult) -> Void) {
    guard let challenge = userInfo["challenge"] as? String else { return completion(.noData) }
    Self.module?.sendEvent("onChallenge", ["challenge": challenge])
    completion(.newData)
  }
}

public final class SupatermPushModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SupatermPush")
    Events("onChallenge", "onActivityToken")
    AsyncFunction("startActivity") { (id: String, channel: String) async throws -> [String: String]? in
      try await PushActivities.shared.start(id, channel: channel)
    }
    AsyncFunction("setActivity") { (id: String, channel: String?) async in
      if channel == nil { await PushActivities.shared.end(id) }
    }
    AsyncFunction("alertRoute") { (payload: [String: Any]) async -> [String: Any]? in
      guard let push = PushEnvelope(payload, purpose: .tap),
            let environment = push.metadata["environmentId"], let thread = push.alert.threadId else { return nil }
      let visible = await MainActor.run { SupatermPushSubscriber.visibleThreads[[environment, thread]] != nil }
      return ["environmentId": environment, "threadId": thread, "visible": visible]
    }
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
