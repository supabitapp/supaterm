import Foundation

// Fetches the archive over several connections at once, each with its own
// URLSession: one session multiplexes every request to a host onto a single
// HTTP/2 connection, and GitHub's CDN caps throughput per connection.
final class ArchiveDownload: NSObject, URLSessionDataDelegate {
  private struct Span {
    var cursor: Int64
    var end: Int64
    var remaining: Int64 { end - cursor }
  }

  private final class Connection {
    let session: URLSession
    var span: Span
    var task: URLSessionDataTask?

    init(session: URLSession, span: Span) {
      self.session = session
      self.span = span
    }
  }

  private static let reportingInterval: Int64 = 1 << 20
  private static let minimumSpan: Int64 = 1 << 20
  private static let stallTimeout: TimeInterval = 15
  private static let retryRounds = 6
  private static let longestRetryAfter: TimeInterval = 60

  private let url: URL
  private let size: Int64
  private let onProgress: @Sendable (Int64) -> Void
  private let file: FileHandle
  private let dispatchQueue = DispatchQueue(label: "com.supaterm.installer.download")
  private let delegateQueue = OperationQueue()
  private var connections: [Connection] = []
  private var orphans: [Span] = []
  private var tuner = ConnectionTuner()
  private var sampler: DispatchSourceTimer?
  private var rangesSupported = false
  private var received: Int64 = 0
  private var lastReported: Int64 = 0
  private var furthest: Int64 = 0
  private var waiting: [Connection] = []
  private var failedRounds = 0
  private var retryAfter: TimeInterval = 0
  private var state = State.idle

  private enum State {
    case idle
    case running(CheckedContinuation<Void, Error>)
    case finished
  }

  init(url: URL, size: Int64, destination: URL, onProgress: @escaping @Sendable (Int64) -> Void) throws {
    self.url = url
    self.size = size
    self.onProgress = onProgress
    guard FileManager.default.createFile(atPath: destination.path, contents: nil) else {
      throw InstallerError.downloadFailed
    }
    file = try FileHandle(forWritingTo: destination)
    try file.truncate(atOffset: UInt64(size))
    delegateQueue.maxConcurrentOperationCount = 1
    delegateQueue.underlyingQueue = dispatchQueue
  }

  func run() async throws {
    try await withTaskCancellationHandler {
      try await withCheckedThrowingContinuation { continuation in
        dispatchQueue.async { self.start(continuation) }
      }
    } onCancel: {
      dispatchQueue.async { self.finish(CancellationError()) }
    }
  }

  private func start(_ continuation: CheckedContinuation<Void, Error>) {
    guard case .idle = state else {
      continuation.resume(throwing: CancellationError())
      return
    }
    state = .running(continuation)
    open(Span(cursor: 0, end: size))
  }

  private func open(_ span: Span) {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.timeoutIntervalForRequest = Self.stallTimeout
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: delegateQueue)
    let connection = Connection(session: session, span: span)
    connections.append(connection)
    request(connection)
  }

  private func request(_ connection: Connection) {
    var request = URLRequest(url: url)
    request.setValue("bytes=\(connection.span.cursor)-\(connection.span.end - 1)", forHTTPHeaderField: "Range")
    let task = connection.session.dataTask(with: request)
    connection.task = task
    task.resume()
  }

  private func connection(for task: URLSessionTask) -> Connection? {
    connections.first { $0.task === task }
  }

  private func steal() -> Span? {
    guard
      rangesSupported,
      let victim = connections.max(by: { $0.span.remaining < $1.span.remaining }),
      victim.span.remaining >= 2 * Self.minimumSpan
    else { return nil }
    let middle = victim.span.cursor + victim.span.remaining / 2
    let stolen = Span(cursor: middle, end: victim.span.end)
    victim.span.end = middle
    return stolen
  }

  private func nextSpan() -> Span? {
    orphans.popLast() ?? steal()
  }

  private func resize() {
    while connections.count > tuner.target, let extra = connections.last {
      retire(extra)
    }
    while connections.count < tuner.target, let span = nextSpan() {
      open(span)
    }
  }

  private func retire(_ connection: Connection) {
    if connection.span.remaining > 0 {
      orphans.append(connection.span)
    }
    connection.task = nil
    connection.session.invalidateAndCancel()
    connections.removeAll { $0 === connection }
  }

  private func startSampling() {
    let timer = DispatchSource.makeTimerSource(queue: dispatchQueue)
    timer.schedule(deadline: .now() + ConnectionTuner.interval, repeating: ConnectionTuner.interval)
    timer.setEventHandler { [weak self] in
      guard let self else { return }
      tuner.sample(received: received)
      resize()
      if tuner.isSettled {
        sampler?.cancel()
      }
    }
    timer.resume()
    sampler = timer
  }

  private func accepts(_ response: URLResponse, for connection: Connection) -> Bool {
    guard let status = (response as? HTTPURLResponse)?.statusCode else { return false }
    if status == 200 {
      streamWhole(on: connection)
      return true
    }
    guard status == 206 else { return false }
    if !rangesSupported {
      rangesSupported = true
      resize()
      startSampling()
    }
    return true
  }

  // A server that ignores ranges sends the whole archive from its first byte,
  // so this connection rewrites everything the others had written.
  private func streamWhole(on connection: Connection) {
    for other in connections where other !== connection {
      other.task = nil
      other.session.invalidateAndCancel()
    }
    connections = [connection]
    orphans.removeAll()
    waiting.removeAll()
    sampler?.cancel()
    rangesSupported = false
    connection.span = Span(cursor: 0, end: size)
    received = 0
    lastReported = 0
  }

  func urlSession(
    _: URLSession,
    dataTask: URLSessionDataTask,
    didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    guard let connection = connection(for: dataTask) else {
      completionHandler(.cancel)
      return
    }
    guard accepts(response, for: connection) else {
      completionHandler(.cancel)
      let response = response as? HTTPURLResponse
      guard let status = response?.statusCode, status == 429 || status >= 500 else {
        finish(InstallerError.downloadFailed)
        return
      }
      let hint = response?.value(forHTTPHeaderField: "Retry-After").flatMap(TimeInterval.init) ?? 0
      retryAfter = max(retryAfter, min(hint, Self.longestRetryAfter))
      tuner.backOff()
      resize()
      return
    }
    completionHandler(.allow)
  }

  func urlSession(_: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard let connection = connection(for: dataTask) else { return }
    let count = Int(min(Int64(data.count), connection.span.remaining))
    do {
      try file.seek(toOffset: UInt64(connection.span.cursor))
      try file.write(contentsOf: data.prefix(count))
    } catch {
      finish(error)
      return
    }
    connection.span.cursor += Int64(count)
    received += Int64(count)
    if received > furthest {
      furthest = received
      failedRounds = 0
    }
    if received - lastReported >= Self.reportingInterval {
      lastReported = received
      onProgress(received)
    }
    if received == size {
      finish(nil)
    } else if connection.span.remaining == 0 {
      dataTask.cancel()
      reassign(connection)
    }
  }

  func urlSession(_: URLSession, task: URLSessionTask, didCompleteWithError _: Error?) {
    guard let connection = connection(for: task) else { return }
    connection.task = nil
    guard connection.span.remaining > 0 else {
      reassign(connection)
      return
    }
    retryLater(connection)
  }

  // Connections that fail together retry together, each round waiting twice as
  // long, so an outage costs rounds rather than one failure per connection.
  private func retryLater(_ connection: Connection) {
    waiting.append(connection)
    guard waiting.count == 1 else { return }
    failedRounds += 1
    guard failedRounds <= Self.retryRounds else {
      finish(InstallerError.downloadFailed)
      return
    }
    let delay = max(retryAfter, pow(2, Double(failedRounds - 1)))
    retryAfter = 0
    dispatchQueue.asyncAfter(deadline: .now() + delay) { [weak self] in
      guard let self else { return }
      let due = waiting
      waiting.removeAll()
      for connection in due where connections.contains(where: { $0 === connection }) {
        request(connection)
      }
    }
  }

  private func reassign(_ connection: Connection) {
    connection.task = nil
    if connections.count <= tuner.target, let span = nextSpan() {
      connection.span = span
      request(connection)
    } else {
      retire(connection)
    }
  }

  private func finish(_ error: Error?) {
    guard case let .running(continuation) = state else {
      state = .finished
      return
    }
    state = .finished
    sampler?.cancel()
    for connection in connections {
      connection.session.invalidateAndCancel()
    }
    connections.removeAll()
    try? file.close()
    if let error {
      continuation.resume(throwing: error)
    } else {
      continuation.resume()
    }
  }
}

// New connections get one interval to ramp up before their throughput is judged.
struct ConnectionTuner {
  static let interval: DispatchTimeInterval = .seconds(1)
  private static let maximum = 16
  private static let requiredGain = 1.15

  private struct Level {
    let connections: Int
    let bytes: Int64
  }

  private enum Phase {
    case warmingUp(previous: Level?)
    case measuring(previous: Level?)
    case settled
  }

  private(set) var target = 8
  private var phase = Phase.warmingUp(previous: nil)
  private var lastReceived: Int64 = 0

  mutating func sample(received: Int64) {
    let bytes = received - lastReceived
    lastReceived = received
    switch phase {
    case let .warmingUp(previous):
      phase = .measuring(previous: previous)
    case let .measuring(previous):
      if let previous, Double(bytes) < Double(previous.bytes) * Self.requiredGain {
        target = previous.connections
        phase = .settled
      } else if target < Self.maximum {
        phase = .warmingUp(previous: Level(connections: target, bytes: bytes))
        target = min(target * 2, Self.maximum)
      } else {
        phase = .settled
      }
    case .settled:
      break
    }
  }

  var isSettled: Bool {
    if case .settled = phase { return true }
    return false
  }

  mutating func backOff() {
    target = max(1, target / 2)
    phase = .settled
  }
}
