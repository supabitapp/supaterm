import Foundation
import Security

enum PushDiagnostics {
  struct Entry: Codable {
    let at: Date
    let reason: PushFailure
  }

  private static func query(_ id: String? = nil) throws -> [String: Any] {
    try PushRecipient.query(id, service: "SupatermPushDiagnostics.v1")
  }

  private static func remove(_ attributes: [String: Any]) throws {
    let status = SecItemDelete(attributes as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw CocoaError(.fileWriteNoPermission) }
  }

  private static func add(_ attributes: [String: Any], data: Data) throws {
    var item = attributes
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    item[kSecValueData as String] = data
    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess || status == errSecDuplicateItem else { throw CocoaError(.fileWriteNoPermission) }
  }

  private static func permission() throws -> [String: Any] {
    try PushRecipient.query("enabled", service: "SupatermPushDiagnosticsOptIn.v1")
  }

  static func configure(_ enabled: Bool) throws {
    guard Bundle.main.infoDictionary?["SupatermPushKeychainGroup"] != nil else { return }
    if enabled {
      try add(permission(), data: Data([1]))
    } else {
      try remove(permission())
    }
  }

  static func entries() throws -> [Entry] {
    guard Bundle.main.infoDictionary?["SupatermPushKeychainGroup"] != nil else { return [] }
    var attributes = try query()
    attributes[kSecReturnAttributes as String] = true
    attributes[kSecReturnData as String] = true
    attributes[kSecMatchLimit as String] = kSecMatchLimitAll
    var items: CFTypeRef?
    let status = SecItemCopyMatching(attributes as CFDictionary, &items)
    if status == errSecItemNotFound { return [] }
    guard status == errSecSuccess, let rows = items as? [[String: Any]] else { throw CocoaError(.fileReadNoPermission) }
    let records = rows.compactMap { row -> (String, Entry)? in
      guard let id = row[kSecAttrAccount as String] as? String,
            let data = row[kSecValueData as String] as? Data,
            let entry = try? JSONDecoder().decode(Entry.self, from: data) else { return nil }
      return (id, entry)
    }.sorted { $0.1.at > $1.1.at }
    let cutoff = Date().addingTimeInterval(-7 * 86400)
    let recent = records.prefix(24).prefix { $0.1.at > cutoff }
    for (id, _) in records.dropFirst(recent.count) { try remove(query(id)) }
    return recent.reversed().map(\.1)
  }

  static func clear() throws {
    guard Bundle.main.infoDictionary?["SupatermPushKeychainGroup"] != nil else { return }
    try remove(query())
  }

  static func record(_ reason: PushFailure) {
    guard let consent = try? permission(), SecItemCopyMatching(consent as CFDictionary, nil) == errSecSuccess else { return }
    let entry = Entry(at: Date(), reason: reason)
    try? add(query(UUID().uuidString), data: JSONEncoder().encode(entry))
    _ = try? entries()
  }
}
