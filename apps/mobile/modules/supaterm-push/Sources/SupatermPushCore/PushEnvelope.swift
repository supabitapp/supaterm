import Foundation
import Compression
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

struct PushRow: Codable, Equatable {
  let threadId: String
  let thread: String
  let project: String
  let status: String
  let age: Int?

  init(from decoder: Decoder) throws {
    var fields = try decoder.unkeyedContainer()
    threadId = try fields.decode(String.self)
    thread = try fields.decode(String.self)
    project = try fields.decode(String.self)
    status = try fields.decode(String.self)
    age = fields.isAtEnd ? nil : try fields.decode(Int.self)
  }

  func encode(to encoder: Encoder) throws {
    var fields = encoder.unkeyedContainer()
    try fields.encode(threadId)
    try fields.encode(thread)
    try fields.encode(project)
    try fields.encode(status)
    if let age { try fields.encode(age) }
  }
}

struct PushItem: Decodable {
  let kind: String
  let threadId: String
  let thread: String

  init(from decoder: Decoder) throws {
    var fields = try decoder.unkeyedContainer()
    kind = try fields.decode(String.self)
    threadId = try fields.decode(String.self)
    thread = try fields.decode(String.self)
  }
}

struct PushAlert: Decodable {
  let rows: [PushRow]?
  let items: [PushItem]?
  let events: [String]?
  let version: Int
  let expiresAt: Int
  let at: Int?
  let count: Int?
  let kind: String
  let threadId: String?
  let project: String?
  let thread: String?
  let model: String?
  let waiting: Int?
  let working: Int?
  let completed: Int?
  let failed: Int?
}

struct PushRecipient: Codable {
  static let service = "SupatermPush.v1"
  let key: Data
  let metadata: [String: String]

  func forActivity(_ channel: String) -> Self {
    let derived = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: key), salt: Data(channel.utf8),
                                         info: Data("supaterm-live-v2".utf8), outputByteCount: 32)
    return Self(key: derived.withUnsafeBytes { Data($0) }, metadata: metadata)
  }
}

extension PushRecipient {
  static func query(_ id: String?, service: String = PushRecipient.service) throws -> [String: Any] {
    guard let group = Bundle.main.infoDictionary?["SupatermPushKeychainGroup"] as? String,
          !group.contains("$(") else { throw CocoaError(.featureUnsupported) }
    var query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccessGroup as String: group
    ]
    query[kSecAttrAccount as String] = id
    return query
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
    let status = SecItemCopyMatching(attributes as CFDictionary, &item)
    if status == errSecItemNotFound { throw PushFailure.missingKey }
    guard status == errSecSuccess,
          let data = item as? Data else { throw PushFailure.keychain }
    return try JSONDecoder().decode(Self.self, from: data)
  }
}

enum PushFailure: String, Error, Codable {
  case payload, missingKey, keychain, recipient, authentication, decode, version, expired, kind, label, content, timeout
}

struct PushEnvelope {
  let payload: Payload
  let alert: PushAlert
  let metadata: [String: String]

  enum Purpose {
    case display, tap, clear, activity(String)

    fileprivate var sizes: [Int] {
      switch self {
      case .display, .tap: return [2092, Payload.completionSize]
      case .clear: return [2092]
      case .activity: return [508]
      }
    }

    var prefix: String {
      if case let .activity(channel) = self { return "supaterm-live-v2:\(channel):" }
      return "supaterm-push-v1:"
    }

    func decode(_ data: Data) -> PushAlert? {
      guard case .activity = self else { return try? JSONDecoder().decode(PushAlert.self, from: data) }
      let limit = 8192
      var buffer = [UInt8](repeating: 0, count: limit)
      let size = data.withUnsafeBytes { bytes in
        guard let source = bytes.bindMemory(to: UInt8.self).baseAddress else { return 0 }
        return compression_decode_buffer(&buffer, limit, source, data.count, nil, COMPRESSION_ZLIB)
      }
      guard size > 0, size < buffer.count else { return nil }
      return try? JSONDecoder().decode(PushAlert.self, from: Data(buffer.prefix(size)))
    }

    private func validCount(_ count: Int?) -> Bool {
      guard let count else { return false }
      return (0 ... Int(Int32.max)).contains(count)
    }

    func accepts(_ alert: PushAlert) -> Bool {
      switch self {
      case .activity:
        return alert.kind == "update" && alert.expiresAt > Int(Date().timeIntervalSince1970) &&
          alert.rows?.isEmpty == false && validCount(alert.working) && validCount(alert.waiting) &&
          validCount(alert.completed ?? 0) && validCount(alert.failed ?? 0)
      case .display: return alert.expiresAt > Int(Date().timeIntervalSince1970) && Purpose.tap.accepts(alert)
      case .clear:
        return alert.kind == "clear" && alert.events?.isEmpty == false &&
          alert.expiresAt > Int(Date().timeIntervalSince1970)
      case .tap: return ["completed", "failed", "approval", "user_input", "test", "batch"].contains(alert.kind)
      }
    }

    fileprivate func acceptsCompletion(_ alert: PushAlert) -> Bool {
      guard alert.kind == "batch" else { return alert.kind == "completed" }
      guard let items = alert.items, let count = alert.count, validCount(count) else { return false }
      return !items.isEmpty && count >= items.count && items.allSatisfy { $0.kind == "completed" }
    }
  }

  struct Payload {
    fileprivate static let completionSize = 508
    let eventId: String
    let ciphertext: Data
    let isCompletion: Bool
    var keyId: String { ciphertext.prefix(16).pushEncoded }

    init?(_ info: [AnyHashable: Any], purpose: Purpose) {
      guard let id = info["eventId"] as? String, id.utf8.count == 43,
            Data(pushEncoded: id)?.pushEncoded == id,
            let text = info["ciphertext"] as? String, let raw = Data(pushEncoded: text),
            purpose.sizes.contains(raw.count) else { return nil }
      eventId = id
      ciphertext = raw
      if case .activity = purpose { isCompletion = false } else { isCompletion = raw.count == Self.completionSize }
    }
  }

  init?(_ info: [AnyHashable: Any], purpose: Purpose = .display, lookup: (String) throws -> PushRecipient = PushRecipient.lookup) {
    try? self.init(opening: info, purpose: purpose, lookup: lookup)
  }

  init(opening info: [AnyHashable: Any], purpose: Purpose = .display,
       lookup: (String) throws -> PushRecipient = PushRecipient.lookup) throws {
    guard let payload = Payload(info, purpose: purpose) else { throw PushFailure.payload }
    try self.init(opening: payload, purpose: purpose, lookup: lookup)
  }

  init(opening payload: Payload, purpose: Purpose, lookup: (String) throws -> PushRecipient) throws {
    let recipient: PushRecipient
    do {
      recipient = try lookup(payload.keyId)
    } catch let failure as PushFailure {
      throw failure
    } catch is DecodingError {
      throw PushFailure.recipient
    } catch {
      throw PushFailure.keychain
    }
    try self.init(opening: payload, purpose: purpose, recipient: recipient)
  }

  init(opening payload: Payload, purpose: Purpose, recipient: PushRecipient) throws {
    let prefix = payload.isCompletion ? "supaterm-completion-v1:" : purpose.prefix
    guard let box = try? AES.GCM.SealedBox(combined: payload.ciphertext.dropFirst(16)),
          let data = try? AES.GCM.open(
            box, using: SymmetricKey(data: recipient.key), authenticating: Data((prefix + payload.eventId).utf8)
          ) else { throw PushFailure.authentication }
    guard let decoded = purpose.decode(data) else { throw PushFailure.decode }
    guard decoded.version == 1 else { throw PushFailure.version }
    guard purpose.accepts(decoded), !payload.isCompletion || purpose.acceptsCompletion(decoded) else {
      if decoded.expiresAt <= Int(Date().timeIntervalSince1970) { throw PushFailure.expired }
      throw PushFailure.kind
    }
    self.payload = payload
    alert = decoded
    metadata = recipient.metadata
  }
}
