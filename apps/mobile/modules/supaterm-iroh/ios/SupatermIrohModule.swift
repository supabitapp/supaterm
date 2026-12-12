import ExpoModulesCore
import Network
import UIKit

public final class SupatermIrohModule: Module {
  // `lazy` is not thread-safe: OnCreate makes the pipe before any other thread can reach it.
  private lazy var pipe = IrohPipe(
    onEvent: { [weak self] session, json in
      self?.sendEvent("onEvent", ["session": session, "json": json])
    },
    onExit: { [weak self] session in self?.sendEvent("onExit", ["session": session]) }
  )
  private let pathMonitor = NWPathMonitor()
  private var grace = UIBackgroundTaskIdentifier.invalid

  public func definition() -> ModuleDefinition {
    Name("SupatermIroh")
    Events("onEvent", "onExit", "onNetworkChange")
    Constant("reportsNetworkChanges") { true }
    OnCreate {
      let pipe = self.pipe
      self.pathMonitor.pathUpdateHandler = { [weak self] _ in
        if let session = pipe.networkChanged() {
          self?.reportChange(session, source: "path")
        }
      }
      self.pathMonitor.start(queue: DispatchQueue(label: "com.supaterm.iroh.path"))
    }
    Function("start") { self.pipe.start() }
    Function("send") { (session: Int, command: String) in
      self.pipe.send(session: session, command: command)
    }
    Function("stop") { (session: Int) in self.pipe.stop(session: session) }
    OnAppEntersBackground { self.beginGrace() }
    OnAppEntersForeground {
      self.endGrace()
      if let session = self.pipe.resume() {
        self.reportChange(session, source: "foreground")
      }
    }
    OnDestroy {
      self.pathMonitor.cancel()
      self.release()
    }
  }

  private func reportChange(_ session: Int, source: String) {
    sendEvent("onNetworkChange", [
      "session": session, "source": source, "sentAtMs": Date().timeIntervalSince1970 * 1000,
    ])
  }

  // iOS reclaims the sockets of a suspended app, and a loopback listener it reclaimed never
  // accepts again. The transport runs only as long as the system grants background time.
  private func beginGrace() {
    guard grace == .invalid else { return }
    guard pipe.isRunning else {
      pipe.suspend()
      return
    }
    grace = UIApplication.shared.beginBackgroundTask(withName: "Supaterm transport grace") { [weak self] in
      self?.release()
    }
    if grace == .invalid { pipe.suspend() }
  }

  private func release() {
    pipe.suspend()
    endGrace()
  }

  private func endGrace() {
    guard grace != .invalid else { return }
    UIApplication.shared.endBackgroundTask(grace)
    grace = .invalid
  }
}
