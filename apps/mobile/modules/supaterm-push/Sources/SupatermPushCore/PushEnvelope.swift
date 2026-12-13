import Foundation
import CryptoKit
import Security

extension Data {
  init?(pushEncoded value: String) {
    let base = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    self.init(base64Encoded: base + String(repeating: "=", count: (4 - base.count % 4) % 4))
  }

  var pushEncoded: String {
    base64EncodedString().replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }
}

struct PushAlert: Decodable {
  let version: Int
  let expiresAt: Int
  let kind: String
  let threadId: String?
  let project: String?
  let thread: String?
  let model: String?
}

struct PushRecipient: Codable {
  let key: Data
  let metadata: [String: String]

  static func query(_ id: String) throws -> [String: Any] {
    guard let group = Bundle.main.infoDictionary?["SupatermPushKeychainGroup"] as? String,
          !group.contains("$(") else { throw CocoaError(.featureUnsupported) }
    return [kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "SupatermPush.v1",
            kSecAttrAccount as String: id, kSecAttrAccessGroup as String: group]
  }

  func save(_ id: String) throws {
    var query = try Self.query(id)
    let data = try JSONEncoder().encode(self)
    query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    query[kSecValueData as String] = data
    let status = SecItemAdd(query as CFDictionary, nil)
    if status == errSecDuplicateItem {
      let updates = [kSecValueData as String: data]
      guard SecItemUpdate(try Self.query(id) as CFDictionary, updates as CFDictionary) == errSecSuccess
      else { throw CocoaError(.fileWriteNoPermission) }
    } else if status != errSecSuccess { throw CocoaError(.fileWriteNoPermission) }
  }

  static func delete(_ id: String) throws {
    let status = SecItemDelete(try query(id) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw CocoaError(.fileWriteNoPermission) }
  }

  static func lookup(_ id: String) throws -> Self {
    var attributes = try query(id)
    attributes[kSecReturnData as String] = true
    var item: CFTypeRef?
    guard SecItemCopyMatching(attributes as CFDictionary, &item) == errSecSuccess,
          let data = item as? Data else { throw CocoaError(.fileReadNoPermission) }
    return try JSONDecoder().decode(Self.self, from: data)
  }
}

struct PushEnvelope {
  let alert: PushAlert
  let metadata: [String: String]
  let eventId: String

  enum Purpose { case display, tap }

  init?(_ info: [AnyHashable: Any], purpose: Purpose = .display, lookup: (String) throws -> PushRecipient = PushRecipient.lookup) {
    guard let id = info["eventId"] as? String, id.utf8.count == 43,
          Data(pushEncoded: id)?.pushEncoded == id,
          let text = info["ciphertext"] as? String, let raw = Data(pushEncoded: text), raw.count == 2092,
          let recipient = try? lookup(raw.prefix(16).pushEncoded),
          let box = try? AES.GCM.SealedBox(combined: raw.dropFirst(16)),
          let data = try? AES.GCM.open(
            box, using: SymmetricKey(data: recipient.key), authenticating: Data("supaterm-push-v1:\(id)".utf8)
          ),
          let decoded = try? JSONDecoder().decode(PushAlert.self, from: data),
          decoded.version == 1, ["completed", "failed", "approval", "user_input", "test"].contains(decoded.kind),
          purpose == .tap || decoded.expiresAt > Int(Date().timeIntervalSince1970) else { return nil }
    alert = decoded
    metadata = recipient.metadata
    eventId = id
  }

  func claim() -> Bool {
    guard let group = Bundle.main.infoDictionary?["SupatermPushAppGroup"] as? String,
          let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return false }
    let directory = root.appendingPathComponent("PushReceipts")
    do {
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      let now = Date()
      for url in try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.creationDateKey]) {
        if let created = try? url.resourceValues(forKeys: [.creationDateKey]).creationDate, now.timeIntervalSince(created) > 600 {
          try? FileManager.default.removeItem(at: url)
        }
      }
      try Data().write(to: directory.appendingPathComponent(eventId), options: .withoutOverwriting)
      return true
    } catch { return false }
  }
}
