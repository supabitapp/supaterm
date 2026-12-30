import CryptoKit
import XCTest
@testable import SupatermPushCore

final class PushCoreTests: XCTestCase {
  func testOnlyAuthenticUnexpiredAlertsRevealTitles() throws {
    let key = Data(repeating: 3, count: 32)
    let recipient = PushRecipient(key: key, metadata: ["environmentId": "paired"])
    let keyId = Data(SHA256.hash(data: key).prefix(16))
    let id = Data(repeating: 1, count: 32).pushEncoded
    func open(_ info: [String: String], purpose: PushEnvelope.Purpose = .display) -> PushEnvelope? {
      PushEnvelope(info, purpose: purpose) { requested in
        XCTAssertEqual(requested, keyId.pushEncoded)
        if case let .activity(channel) = purpose { return recipient.forActivity(channel) }
        return recipient
      }
    }
    func envelope(expiresAt: Int, kind: String = "approval", prefix: String = "supaterm-push-v1:", encryptionKey: Data? = nil,
                  extra: String = #""rows":[["other","Second","Project","failed"]]"#) throws -> [String: String] {
      let json = #"""
      {"version":1,"expiresAt":\#(expiresAt),"kind":"\#(kind)","thread":"Private",
       "working":0,"waiting":0,\#(extra)}
      """#
      var plaintext = Data(json.utf8)
      if encryptionKey != nil { plaintext = try (plaintext as NSData).compressed(using: .zlib) as Data }
      plaintext.append(Data(repeating: 32, count: (encryptionKey == nil ? 2048 : 464) - plaintext.count))
      let sealed = try AES.GCM.seal(plaintext, using: SymmetricKey(data: encryptionKey ?? key),
                                    authenticating: Data((prefix + id).utf8))
      return ["eventId": id, "ciphertext": (keyId + (try XCTUnwrap(sealed.combined))).pushEncoded]
    }
    var valid = try envelope(expiresAt: Int(Date().timeIntervalSince1970) + 120)
    XCTAssertEqual(open(valid)?.alert.thread, "Private")
    let cardKey = recipient.forActivity("card").key
    XCTAssertNotEqual(cardKey, key)
    XCTAssertNotEqual(cardKey, recipient.forActivity("other").key)
    let activity = try envelope(expiresAt: Int(Date().timeIntervalSince1970) + 120, kind: "update",
                                prefix: "supaterm-live-v2:card:", encryptionKey: cardKey)
    let decoded = try XCTUnwrap(open(activity, purpose: .activity("card")))
    XCTAssertEqual(decoded.alert.thread, "Private")
    XCTAssertEqual(decoded.alert.rows?.first?.status, "failed")
    XCTAssertNil(open(activity, purpose: .activity("other")))
    XCTAssertNil(open(activity))
    XCTAssertNil(open(valid, purpose: .activity("card")))
    let old = try envelope(expiresAt: 1)
    XCTAssertNil(open(old))
    XCTAssertThrowsError(try PushEnvelope(opening: old) { _ in recipient }) {
      XCTAssertEqual($0 as? PushFailure, .expired)
    }
    XCTAssertThrowsError(try PushEnvelope(opening: valid) { _ in throw PushFailure.missingKey }) {
      XCTAssertEqual($0 as? PushFailure, .missingKey)
    }
    XCTAssertEqual(open(old, purpose: .tap)?.alert.thread, "Private")
    let now = Int(Date().timeIntervalSince1970)
    let aged = try envelope(expiresAt: now + 120, kind: "update", prefix: "supaterm-live-v2:card:", encryptionKey: cardKey,
                            extra: #""at":\#(now),"rows":[["other","Second","Project","starting",30]]"#)
    let row = try XCTUnwrap(open(aged, purpose: .activity("card"))?.alert.rows?.first)
    XCTAssertEqual(row.status, "starting")
    XCTAssertEqual(row.age, 30)
    XCTAssertNil(decoded.alert.rows?.first?.age)
    let batch = try envelope(expiresAt: now + 120, kind: "batch",
                             extra: #""threadId":"first","count":3,"items":[["failed","first","Build"],["approval","second","Deploy"]]"#)
    XCTAssertEqual(open(batch)?.alert.items?.map(\.thread), ["Build", "Deploy"])
    XCTAssertEqual(open(batch, purpose: .tap)?.alert.threadId, "first")
    let clear = try envelope(expiresAt: now + 120, kind: "clear", extra: #""events":["read"]"#)
    XCTAssertEqual(open(clear, purpose: .clear)?.alert.events, ["read"])
    XCTAssertNil(open(clear))
    XCTAssertNil(open(valid, purpose: .clear))
    valid["eventId"] = Data(repeating: 2, count: 32).pushEncoded
    XCTAssertThrowsError(try PushEnvelope(opening: valid) { _ in recipient }) {
      XCTAssertEqual($0 as? PushFailure, .authentication)
    }
    XCTAssertNil(open(valid))
    XCTAssertNil(open(valid, purpose: .tap))
  }
}
