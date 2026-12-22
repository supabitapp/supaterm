import Foundation
import LocalAuthentication
import os
import Security

final class SupatermCredentialKeychain: @unchecked Sendable {
  private enum Route {
    case destination([String])
    case pending([String])
    case unverified(service: String)

    var groups: [String] {
      switch self {
      case .destination(let groups), .pending(let groups): groups
      case .unverified: []
      }
    }

    var isPending: Bool {
      if case .destination = self { return false }
      return true
    }
  }

  private struct Lookup {
    let status: OSStatus
    var service: String?

    var isAbsent: Bool {
      service == nil && (status == errSecItemNotFound || status == errSecSuccess)
    }
  }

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
  private let logger = Logger(subsystem: "com.supaterm.mobile", category: "credential-keychain")
  private var routes: [String: Route] = [:]

  private init() {}

  var isConfigured: Bool { destination != nil }

  func prepare() -> [String: [String: Any]] {
    dispatchPrecondition(condition: .onQueue(queue))
    for key in Self.keys where routes[key]?.isPending != false {
      routes[key] = relocate(key)
    }
    if routes.values.contains(where: \.isPending) {
      logger.notice("Credential Keychain migration pending.")
    } else {
      logger.notice("Credential Keychain migration complete.")
    }
    return routes.mapValues { ["groups": $0.groups, "pending": $0.isPending] }
  }

  func groupsForSyncWrite(_ key: String) -> [String]? {
    guard key == Self.voiceGrantKey else { return nil }
    return queue.sync {
      if let route = routes[key] { return route.groups }
      let route = relocate(key)
      routes[key] = route
      return route.groups
    }
  }

  private func relocate(_ key: String) -> Route {
    guard let destination else { return .pending([]) }
    let previous = routes[key] ?? .pending([])
    let destinationGroups = [destination] + (source.map { [$0] } ?? [])
    let target = lookup(key, in: destination)
    if let service = target.service {
      if case .unverified(let expected) = previous, expected != service { return previous }
      return .destination(destinationGroups)
    }
    if target.status == errSecMissingEntitlement {
      if case .unverified = previous { return previous }
      return .pending(source.map { [$0] } ?? [])
    }
    guard target.isAbsent, let source else { return previous }

    let legacy = lookup(key, in: source)
    guard let service = legacy.service else {
      if case .unverified = previous { return previous }
      return legacy.isAbsent ? .destination(destinationGroups) : previous
    }
    if case .unverified(let expected) = previous, expected != service { return previous }
    return move(key, service: service, from: source, to: destination, previous: previous)
  }

  private func move(_ key: String, service: String, from source: String, to destination: String, previous: Route) -> Route {
    var query = itemQuery(key, in: source)
    query[kSecAttrService as String] = service
    let status = SecItemUpdate(query as CFDictionary, [kSecAttrAccessGroup: destination] as CFDictionary)
    if status == errSecSuccess || status == errSecDuplicateItem {
      let verification = lookup(key, in: destination)
      if verification.service == service { return .destination([destination, source]) }
      if verification.isAbsent, lookup(key, in: source).service == service { return .pending([source]) }
      return .unverified(service: service)
    }
    if status == errSecInteractionNotAllowed || status == errSecNotAvailable {
      return previous
    }
    return .pending([source])
  }

  private func lookup(_ key: String, in group: String) -> Lookup {
    var query = itemQuery(key, in: group)
    query[kSecMatchLimit as String] = kSecMatchLimitAll
    query[kSecReturnAttributes as String] = true
    var result: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess else { return Lookup(status: status) }
    guard let items = result as? [[String: Any]] else { return Lookup(status: errSecDecode) }
    let services = Set(items.compactMap { $0[kSecAttrService as String] as? String })
    return Lookup(status: status, service: Self.services.first(where: services.contains))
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
