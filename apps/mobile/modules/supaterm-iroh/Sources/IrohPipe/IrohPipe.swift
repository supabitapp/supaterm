import Foundation
import SupatermIrohFFI

/// Runs at most one transport at a time and tags everything it reports with that run's session,
/// so a listener can tell a new run's events from the tail of the one it replaced.
final class IrohPipe {
  typealias Deliver = (_ session: Int, _ json: String) -> Void

  private final class Listener {
    let session: Int
    let deliver: Deliver

    init(session: Int, deliver: @escaping Deliver) {
      self.session = session
      self.deliver = deliver
    }
  }

  private struct Running {
    let session: Int
    let handle: OpaquePointer
    let listener: Unmanaged<Listener>

    func close() {
      supaterm_iroh_stop(handle)
      listener.release()
    }
  }

  private enum State {
    case idle
    case running(Running)
    case released
  }

  private static let networkChange = #"{"type":"network.change"}"#

  private static let deliver: supaterm_iroh_callback = { context, event in
    guard let context else { return }
    let listener = Unmanaged<Listener>.fromOpaque(context).takeUnretainedValue()
    listener.deliver(listener.session, String(cString: event))
  }

  private let lock = NSLock()
  private let teardown = DispatchQueue(label: "com.supaterm.iroh.teardown")
  private let onEvent: Deliver
  private let onExit: (_ session: Int) -> Void
  private var state = State.idle
  private var sessions = 0

  /// `onExit` reports a session this pipe ended on its own: replaced by a newer one, or suspended.
  init(onEvent: @escaping Deliver, onExit: @escaping (_ session: Int) -> Void) {
    self.onEvent = onEvent
    self.onExit = onExit
  }

  deinit {
    if case let .running(running) = state { running.close() }
  }

  var isRunning: Bool {
    lock.lock()
    defer { lock.unlock() }
    if case .running = state { return true }
    return false
  }

  /// Starts a fresh transport in place of the running one. Returns its session, or 0 when the
  /// pipe is suspended or the library cannot start.
  func start() -> Int {
    lock.lock()
    if case .released = state {
      lock.unlock()
      return 0
    }
    let previous = running
    sessions += 1
    let session = sessions
    let listener = Unmanaged.passRetained(Listener(session: session, deliver: onEvent))
    let handle = supaterm_iroh_start(Self.deliver, listener.toOpaque())
    if let handle {
      state = .running(Running(session: session, handle: handle, listener: listener))
    } else {
      listener.release()
      state = .idle
    }
    lock.unlock()
    if let previous {
      onExit(previous.session)
      teardown.async { previous.close() }
    }
    return handle == nil ? 0 : session
  }

  func send(session: Int, command: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard let running, running.session == session else { return false }
    return supaterm_iroh_send(running.handle, command)
  }

  func stop(session: Int) {
    lock.lock()
    guard let running, running.session == session else {
      lock.unlock()
      return
    }
    state = .idle
    lock.unlock()
    teardown.async { running.close() }
  }

  /// Ends the running transport before returning and refuses new ones until `resume`.
  func suspend() {
    lock.lock()
    let previous = running
    state = .released
    lock.unlock()
    guard let previous else { return }
    onExit(previous.session)
    previous.close()
  }

  @discardableResult
  func resume() -> Int? {
    lock.lock()
    if case .released = state { state = .idle }
    lock.unlock()
    return networkChanged()
  }

  @discardableResult
  func networkChanged() -> Int? {
    lock.lock()
    defer { lock.unlock() }
    guard let running, supaterm_iroh_send(running.handle, Self.networkChange) else { return nil }
    return running.session
  }

  private var running: Running? {
    if case let .running(running) = state { return running }
    return nil
  }
}
