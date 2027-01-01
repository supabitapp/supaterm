import UserNotifications
import XCTest
@testable import SupatermPushCore

/// Opens what hosts really send. apps/server/src/push/testing/messages.ts seals these samples.
final class HostMessageTests: XCTestCase {
  private struct Samples: Decodable {
    struct Message: Decodable {
      let name: String
      let opens: String
      let eventId: String
      let ciphertext: String
    }
    let key: String
    let channel: String
    let messages: [Message]
  }

  func testOpensEveryMessageHostsSend() throws {
    let root = (1 ... 7).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
    let file = root.appendingPathComponent("apps/server/src/push/testing/messages.json")
    let samples = try JSONDecoder().decode(Samples.self, from: Data(contentsOf: file))
    XCTAssertFalse(samples.messages.isEmpty)
    let recipient = PushRecipient(key: try XCTUnwrap(Data(pushEncoded: samples.key)), metadata: [
      "environmentId": "host", "completed": "Completed", "failed": "Failed", "approval": "Approval",
      "user_input": "Question", "test": "Working", "batch": "Updates", "batch2": "2 updates"
    ])

    for message in samples.messages where message.opens != "androidCard" {
      let info = ["eventId": message.eventId, "ciphertext": message.ciphertext]
      switch message.opens {
      case "alert", "completion":
        let content = try PushDelivery(info).render(UNNotificationContent()) { _ in recipient }
        switch message.name {
        case "test": XCTAssertEqual(content.title, "Supaterm", message.name)
        case "batch", "compact batch":
          XCTAssertEqual(content.title, "2 updates", message.name)
          XCTAssertTrue(content.body.contains("Deploy 🚀\n") && content.body.contains("Build"), message.name)
        default:
          XCTAssertEqual(content.title, "Deploy 🚀", message.name)
          XCTAssertTrue(content.body.hasSuffix(" · Supaterm · model"), message.name)
        }
        guard message.name != "test" else { continue }
        XCTAssertEqual(PushDelivery(info).route { _ in recipient },
                       .thread(environment: "host", id: "deploy", isSummary: message.name.hasSuffix("batch")), message.name)
      case "clear":
        let clear = try PushEnvelope(opening: info, purpose: .clear) { _ in recipient }
        XCTAssertEqual(clear.alert.events, [String(repeating: "a", count: 43)], message.name)
      case "iosCard":
        let card = try PushEnvelope(opening: info, purpose: .activity(samples.channel)) { _ in
          recipient.forActivity(samples.channel)
        }
        XCTAssertEqual(card.alert.rows?.map(\.threadId), ["deploy", "build", "docs"], message.name)
        XCTAssertEqual(card.alert.rows?.first?.status, "approval", message.name)
        XCTAssertEqual(card.alert.waiting, 1, message.name)
      default: XCTFail("No test opens \(message.name)")
      }
    }
  }
}
