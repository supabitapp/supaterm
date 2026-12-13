#if os(iOS)
import ActivityKit
import Foundation
import Security

struct PushActivity: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    let eventId: String
    let ciphertext: String
  }
  let keyId: String
  let channel: String
}

struct WidgetSnapshot: PushItem {
  static let service = "SupatermPush.widget.v1"
  static let kind = "AgentActivity"
  let channel: String
  let state: PushActivity.ContentState

  var push: PushEnvelope? {
    PushEnvelope(["eventId": state.eventId, "ciphertext": state.ciphertext], purpose: .activity(channel))
  }

  static func latest() throws -> [Self] {
    var attributes = try query("")
    attributes.removeValue(forKey: kSecAttrAccount as String)
    attributes[kSecReturnAttributes as String] = true
    attributes[kSecMatchLimit as String] = kSecMatchLimitAll
    var items: CFTypeRef?
    let status = SecItemCopyMatching(attributes as CFDictionary, &items)
    if status == errSecItemNotFound { return [] }
    guard status == errSecSuccess, let accounts = items as? [[String: Any]] else {
      throw CocoaError(.fileReadNoPermission)
    }
    return accounts.compactMap { account in
      guard let id = account[kSecAttrAccount as String] as? String else { return nil }
      return try? lookup(id)
    }
  }
}
#endif
