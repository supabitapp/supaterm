import Foundation
import LocalAuthentication
import Security

final class SupatermCredentialKeychain: @unchecked Sendable {
  static let shared = SupatermCredentialKeychain()
  private static let voiceGrantKey = "supaterm.voice.audio-grant.v1"
  private static let keys = [
    voiceGrantKey,
    "supaterm.connection-catalog.v1",
    "supaterm.connection-catalog.v1.unreadable",
    "supaterm.agent-awareness.device-id",
    "supaterm.recent-thread-shortcuts",
    "supaterm.preferences.fallback",
    "supaterm.push.v1",
  ]
  private static let services = ["app:no-auth", "app:auth", "app"]

  let queue = DispatchQueue(label: "com.supaterm.mobile.credential-keychain", qos: .userInitiated)
  private let destination = Bundle.main.object(forInfoDictionaryKey: "SupatermCredentialKeychainGroup") as? String
  private let source: String? = {
    guard
      let group = Bundle.main.object(forInfoDictionaryKey: "SupatermLegacyCredentialKeychainGroup") as? String,
      let bundle = Bundle.main.bundleIdentifier,
      group.hasSuffix(".\(bundle)"),
      !group.contains("$(")
    else { return nil }
    return group
  }()
  private lazy var noInteractionContext: LAContext = {
    let context = LAContext()
    context.interactionNotAllowed = true
    return context
  }()
  private var routes: [String: [String]] = [:]

  private init() {}

  var isConfigured: Bool { destination != nil }

  func prepare() -> [String: [String]] {
    for key in Self.keys {
      _ = groups(for: key)
    }
    return routes
  }

  func groupsForSyncWrite(_ key: String) -> [String]? {
    guard key == Self.voiceGrantKey else { return nil }
    return queue.sync { groups(for: key) }
  }

  private func groups(for key: String) -> [String] {
    dispatchPrecondition(condition: .onQueue(queue))
    if let groups = routes[key], !groups.isEmpty { return groups }
    let groups = relocate(key)
    routes[key] = groups
    return groups
  }

  private func relocate(_ key: String) -> [String] {
    guard let destination else { return [] }
    let target = lookup(key, in: destination)
    if target.status == errSecMissingEntitlement { return source.map { [$0] } ?? [] }
    let destinationGroups = [destination] + (source.map { [$0] } ?? [])
    if target.service != nil { return destinationGroups }
    guard target.status == errSecItemNotFound || target.status == errSecSuccess, let source else {
      return []
    }

    let legacy = lookup(key, in: source)
    guard let service = legacy.service else {
      return legacy.status == errSecItemNotFound || legacy.status == errSecSuccess
        ? destinationGroups
        : []
    }

    var query = itemQuery(key, in: source)
    query[kSecAttrService as String] = service
    let status = SecItemUpdate(query as CFDictionary, [kSecAttrAccessGroup: destination] as CFDictionary)
    if status == errSecSuccess { return destinationGroups }
    if status == errSecInteractionNotAllowed || status == errSecNotAvailable { return [] }
    if status == errSecDuplicateItem, lookup(key, in: destination).service != nil {
      return destinationGroups
    }
    return [source]
  }

  private func lookup(_ key: String, in group: String) -> (status: OSStatus, service: String?) {
    var query = itemQuery(key, in: group)
    query[kSecMatchLimit as String] = kSecMatchLimitAll
    query[kSecReturnAttributes as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess else { return (status, nil) }
    guard let items = result as? [[String: Any]] else { return (errSecDecode, nil) }
    let services = Set(items.compactMap { $0[kSecAttrService as String] as? String })
    return (status, Self.services.first(where: services.contains))
  }

  private func itemQuery(_ key: String, in group: String) -> [String: Any] {
    let account = Data(key.utf8)
    return [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrAccessGroup as String: group,
      kSecAttrAccount as String: account,
      kSecAttrGeneric as String: account,
      kSecUseAuthenticationContext as String: noInteractionContext,
    ]
  }
}
