import CryptoKit
import UserNotifications
import XCTest
@testable import SupatermPushCore

final class PushDeliveryTests: XCTestCase {
  private struct Host {
    let recipient: PushRecipient
    let keyId: Data

    init(_ environment: String, seed: UInt8) {
      let key = Data(repeating: seed, count: 32)
      keyId = Data(SHA256.hash(data: key).prefix(16))
      var labels = ["environmentId": environment, "completed": "Run completed", "failed": "Run failed",
                    "short_completed": "Done", "batch": "Thread updates"]
      for count in 1 ... 25 { labels["batch\(count)"] = "\(count) thread updates" }
      recipient = PushRecipient(key: key, metadata: labels)
    }

    func seal(_ event: UInt8, _ fields: String, lifetime: Int = 120, compact: Bool = true,
              prefix: String? = nil) throws -> [String: String] {
      let id = Data(repeating: event, count: 32).pushEncoded
      let expiresAt = Int(Date().timeIntervalSince1970) + lifetime
      var plaintext = Data(#"{"version":1,"expiresAt":\#(expiresAt),\#(fields)}"#.utf8)
      plaintext.append(Data(repeating: 32, count: (compact ? 464 : 2048) - plaintext.count))
      let prefix = prefix ?? (compact ? "supaterm-completion-v1:" : "supaterm-push-v1:")
      let sealed = try AES.GCM.seal(plaintext, using: SymmetricKey(data: recipient.key),
                                    authenticating: Data((prefix + id).utf8))
      return ["eventId": id, "ciphertext": (keyId + (try XCTUnwrap(sealed.combined))).pushEncoded]
    }
  }

  private let studio = Host("studio", seed: 3)
  private let laptop = Host("laptop", seed: 4)

  private func lookup(_ id: String) throws -> PushRecipient {
    guard let host = [studio, laptop].first(where: { $0.keyId.pushEncoded == id }) else { throw PushFailure.missingKey }
    return host.recipient
  }

  private func completed(_ thread: String) -> String {
    #""kind":"completed","threadId":"\#(thread)","thread":"\#(thread.capitalized)","project":"App","model":"M""#
  }

  private func push(_ entries: [String: String]...) throws -> [AnyHashable: Any] {
    var info: [AnyHashable: Any] = entries[0]
    if entries.count > 1 {
      info["moreCompletions"] = String(decoding: try JSONEncoder().encode(Array(entries.dropFirst())), as: UTF8.self)
    }
    return info
  }

  private func show(_ info: [AnyHashable: Any]) throws -> UNNotificationContent {
    let content = UNMutableNotificationContent()
    content.userInfo = info
    content.sound = .default
    return try PushDelivery(info).render(content, lookup: lookup)
  }

  private func sound(_ name: String) -> UNNotificationSound {
    UNNotificationSound(named: UNNotificationSoundName(rawValue: name))
  }

  func testCompactCompletionLooksLikeAnOrdinaryAlert() throws {
    let sealed = try studio.seal(1, completed("build"))
    XCTAssertEqual(sealed["ciphertext"]?.count, 678)
    let compact = try show(push(sealed))
    let legacy = try show(push(studio.seal(2, completed("build"), compact: false)))
    for content in [compact, legacy] {
      XCTAssertEqual(content.title, "Build")
      XCTAssertEqual(content.body, "Run completed · App · M")
      XCTAssertEqual(content.threadIdentifier, "studio/build")
      XCTAssertEqual(content.sound, sound("glass_completion.wav"))
      XCTAssertEqual(PushDelivery(content.userInfo).route(lookup: lookup),
                     .thread(environment: "studio", id: "build", isSummary: false))
    }
    let batch = try show(push(studio.seal(3, #""kind":"batch","threadId":"a","count":6,"items":[["completed","a","A"]]"#)))
    XCTAssertEqual(batch.title, "6 thread updates")
    XCTAssertEqual(batch.threadIdentifier, "studio")
    XCTAssertEqual(batch.sound, sound("glass_completion.wav"))
    let truncated = #""kind":"batch","threadId":"a","count":6,"items":[["completed","a","A"]]"#
    XCTAssertEqual(try show(push(studio.seal(4, truncated, compact: false))).sound, sound("glass_input.wav"))
  }

  func testCompactEnvelopeOnlyCarriesCurrentCompletions() throws {
    for fields in [
      #""kind":"failed","threadId":"a","thread":"A""#,
      #""kind":"batch","threadId":"a","count":2,"items":[["completed","a","A"],["failed","b","B"]]"#,
      #""kind":"batch","threadId":"a","count":\#(Int.max),"items":[["completed","a","A"]]"#
    ] {
      XCTAssertThrowsError(try show(push(studio.seal(1, fields)))) { XCTAssertEqual($0 as? PushFailure, .kind) }
    }
    XCTAssertThrowsError(try show(push(studio.seal(1, completed("a"), prefix: "supaterm-push-v1:")))) {
      XCTAssertEqual($0 as? PushFailure, .authentication)
    }
    let expired = try push(studio.seal(1, completed("a"), lifetime: -1))
    XCTAssertThrowsError(try show(expired)) { XCTAssertEqual($0 as? PushFailure, .expired) }
    XCTAssertEqual(PushDelivery(expired).route(lookup: lookup), .thread(environment: "studio", id: "a", isSummary: false))
  }

  func testSharedPushSummarizesEveryHostItCanOpen() throws {
    var forged = try studio.seal(1, completed("forged"))
    forged["eventId"] = Data(repeating: 9, count: 32).pushEncoded
    let batch = #""kind":"batch","threadId":"deploy","count":5,"items":[["completed","deploy","Deploy"],["completed","docs","Docs"]]"#
    let content = try show(push(forged, laptop.seal(2, batch), studio.seal(3, completed("build"))))
    XCTAssertEqual(content.title, "6 thread updates")
    XCTAssertEqual(content.body, "Done · Deploy\nDone · Docs\nDone · Build")
    XCTAssertEqual(content.threadIdentifier, "")
    XCTAssertEqual(content.sound, sound("glass_completion.wav"))
    XCTAssertEqual(PushDelivery(content.userInfo).route(lookup: lookup),
                   .thread(environment: "laptop", id: "deploy", isSummary: true))

    let alone = try show(push(forged, studio.seal(3, completed("build"))))
    XCTAssertEqual(alone.title, "Build")
    XCTAssertEqual(PushDelivery(alone.userInfo).route(lookup: lookup),
                   .thread(environment: "studio", id: "build", isSummary: false))
  }

  func testTapRecoversAMissingKey() throws {
    let info = try push(studio.seal(1, completed("build")), laptop.seal(2, completed("deploy")))
    XCTAssertEqual(PushDelivery(info).route { _ in throw PushFailure.missingKey }, .missingKey(studio.keyId.pushEncoded))
    XCTAssertEqual(PushDelivery(info).route(recovered: laptop.recipient),
                   .thread(environment: "laptop", id: "deploy", isSummary: true))
  }

  func testSharedAlertStaysUntilEveryHostIsReadOrRemoved() throws {
    let first = try studio.seal(1, completed("build")), second = try laptop.seal(2, completed("deploy"))
    let events = try [first, second].map { try XCTUnwrap($0["eventId"]) }
    let start = Date()
    var read = ReadEvents()
    read.note([events[0]], at: start)
    read.prune(keeping: [], at: start)
    read = ReadEvents(saved: read.dates)

    let shared = try show(push(first, second)).userInfo
    XCTAssertFalse(read.covers(shared))
    XCTAssertTrue(read.covers(first))
    let later = start.addingTimeInterval(7 * 86_400)
    read.prune(keeping: [shared], at: later)
    var removed = read
    read.note([events[1]], at: later)
    XCTAssertTrue(read.covers(shared))

    removed.note(PushDelivery(shared).events(from: "other"), at: later)
    XCTAssertFalse(removed.covers(shared))
    removed.note(PushDelivery(shared).events(from: "laptop"), at: later)
    XCTAssertTrue(removed.covers(shared))

    removed.prune(keeping: [], at: later.addingTimeInterval(2 * 86_400))
    XCTAssertTrue(removed.dates.isEmpty)
  }
}
