import XCTest
@testable import IrohPipe

private final class Recorder: @unchecked Sendable {
  private let lock = NSLock()
  private var events: [(session: Int, json: String)] = []
  private var exits: [Int] = []
  private var waiters: [(session: Int, type: String, expectation: XCTestExpectation)] = []

  func event(_ session: Int, _ json: String) {
    lock.lock()
    events.append((session, json))
    let matched = waiters.filter { $0.session == session && json.contains("\"type\":\"\($0.type)\"") }
    waiters.removeAll { waiter in matched.contains { $0.expectation === waiter.expectation } }
    lock.unlock()
    for waiter in matched { waiter.expectation.fulfill() }
  }

  func exit(_ session: Int) {
    lock.lock()
    exits.append(session)
    lock.unlock()
  }

  func expect(_ type: String, from session: Int) -> XCTestExpectation {
    let expectation = XCTestExpectation(description: "\(type) from session \(session)")
    lock.lock()
    if events.contains(where: { $0.session == session && $0.json.contains("\"type\":\"\(type)\"") }) {
      expectation.fulfill()
    } else {
      waiters.append((session, type, expectation))
    }
    lock.unlock()
    return expectation
  }

  func json(_ type: String, from session: Int) -> String? {
    lock.lock()
    defer { lock.unlock() }
    return events.first { $0.session == session && $0.json.contains("\"type\":\"\(type)\"") }?.json
  }

  var exited: [Int] {
    lock.lock()
    defer { lock.unlock() }
    return exits
  }

  func count(from session: Int) -> Int {
    lock.lock()
    defer { lock.unlock() }
    return events.filter { $0.session == session }.count
  }
}

final class IrohPipeTests: XCTestCase {
  private func makePipe() -> (IrohPipe, Recorder) {
    let recorder = Recorder()
    return (IrohPipe(onEvent: recorder.event, onExit: recorder.exit), recorder)
  }

  func testCommandsReachTheLibraryAndItsEventsComeBackTaggedWithTheSession() {
    let (pipe, recorder) = makePipe()
    let session = pipe.start()
    XCTAssertGreaterThan(session, 0)
    wait(for: [recorder.expect("hello", from: session)], timeout: 10)
    XCTAssertEqual(recorder.json("hello", from: session)?.contains("\"protocol\":1"), true)

    XCTAssertTrue(pipe.send(session: session, command: #"{"type":"dial.close","id":"echo"}"#))
    wait(for: [recorder.expect("dial.closed", from: session)], timeout: 10)
    XCTAssertEqual(recorder.json("dial.closed", from: session), #"{"type":"dial.closed","id":"echo"}"#)

    XCTAssertFalse(pipe.send(session: session, command: "not json"))
    XCTAssertFalse(pipe.send(session: session + 1, command: #"{"type":"network.change"}"#))
    XCTAssertEqual(pipe.networkChanged(), session)

    pipe.stop(session: session)
    XCTAssertFalse(pipe.send(session: session, command: #"{"type":"network.change"}"#))
    XCTAssertEqual(recorder.exited, [])
  }

  func testStartingAgainReplacesTheRunningTransport() {
    let (pipe, recorder) = makePipe()
    let first = pipe.start()
    let second = pipe.start()
    XCTAssertNotEqual(first, second)
    XCTAssertEqual(recorder.exited, [first])
    XCTAssertFalse(pipe.send(session: first, command: #"{"type":"dial.close","id":"old"}"#))
    XCTAssertTrue(pipe.send(session: second, command: #"{"type":"dial.close","id":"new"}"#))
    wait(for: [recorder.expect("dial.closed", from: second)], timeout: 10)
    XCTAssertNil(recorder.json("dial.closed", from: first))
    pipe.stop(session: second)
  }

  func testSuspendingEndsTheTransportAndRefusesANewOneUntilResumed() {
    let (pipe, recorder) = makePipe()
    let session = pipe.start()
    wait(for: [recorder.expect("hello", from: session)], timeout: 10)
    XCTAssertTrue(pipe.isRunning)

    pipe.suspend()
    let delivered = recorder.count(from: session)
    XCTAssertEqual(recorder.exited, [session])
    XCTAssertFalse(pipe.isRunning)
    XCTAssertEqual(pipe.start(), 0)
    XCTAssertFalse(pipe.send(session: session, command: #"{"type":"network.change"}"#))

    XCTAssertNil(pipe.resume())
    let resumed = pipe.start()
    XCTAssertGreaterThan(resumed, session)
    wait(for: [recorder.expect("hello", from: resumed)], timeout: 10)
    XCTAssertEqual(recorder.count(from: session), delivered)
    pipe.suspend()
    XCTAssertEqual(recorder.exited, [session, resumed])
  }
}
