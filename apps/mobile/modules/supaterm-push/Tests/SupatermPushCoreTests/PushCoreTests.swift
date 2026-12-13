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
        return recipient
      }
    }
    func envelope(expiresAt: Int) throws -> [String: String] {
      var plaintext = Data(#"{"version":1,"expiresAt":\#(expiresAt),"kind":"approval","thread":"Private"}"#.utf8)
      plaintext.append(Data(repeating: 32, count: 2048 - plaintext.count))
      let sealed = try AES.GCM.seal(plaintext, using: SymmetricKey(data: key),
                                    authenticating: Data("supaterm-push-v1:\(id)".utf8))
      return ["eventId": id, "ciphertext": (keyId + (try XCTUnwrap(sealed.combined))).pushEncoded]
    }
    var valid = try envelope(expiresAt: Int(Date().timeIntervalSince1970) + 120)
    XCTAssertEqual(open(valid)?.alert.thread, "Private")
    let old = try envelope(expiresAt: 1)
    XCTAssertNil(open(old))
    XCTAssertEqual(open(old, purpose: .tap)?.alert.thread, "Private")
    valid["eventId"] = Data(repeating: 2, count: 32).pushEncoded
    XCTAssertNil(open(valid))
    XCTAssertNil(open(valid, purpose: .tap))
  }
}
