import Foundation
import Security

enum PushDiagnostics {
  struct Entry: Codable {
    let at: Date
    let reason: PushFailure
  }

  private static var query: [String: Any]? {
    guard var query = try? PushRecipient.query("fallbacks") else { return nil }
    query[kSecAttrService as String] = "SupatermPushDiagnostics.v1"
    return query
  }

  static func configure(_ enabled: Bool) {
    guard var attributes = query else { return }
    if !enabled {
      SecItemDelete(attributes as CFDictionary)
      return
    }
    attributes[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    attributes[kSecValueData as String] = Data("[]".utf8)
    SecItemAdd(attributes as CFDictionary, nil)
  }

  static func entries() -> [Entry]? {
    guard var attributes = query else { return nil }
    attributes[kSecReturnData as String] = true
    var item: CFTypeRef?
    guard SecItemCopyMatching(attributes as CFDictionary, &item) == errSecSuccess,
          let data = item as? Data,
          let entries = try? JSONDecoder().decode([Entry].self, from: data) else { return nil }
    let cutoff = Date().addingTimeInterval(-7 * 86400)
    return entries.filter { $0.at > cutoff }
  }

  static func clear() {
    replace([])
  }

  private static func replace(_ entries: [Entry]) {
    guard let query, let data = try? JSONEncoder().encode(entries) else { return }
    SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
  }

  static func record(_ reason: PushFailure) {
    guard let previous = entries() else { return }
    replace(previous.suffix(23) + [Entry(at: Date(), reason: reason)])
  }
}
