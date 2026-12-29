#if os(iOS)
import ActivityKit
import Foundation

struct ActivityUpdate: Codable, Hashable {
  let eventId: String
  let ciphertext: String

  var keyId: String? { Data(pushEncoded: ciphertext)?.prefix(16).pushEncoded }
}

struct PushActivity: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    let updates: [ActivityUpdate]?
    let more: Bool?
    static let starting = Self(updates: [], more: false)

    var isCurrentFormat: Bool { updates != nil }
    var isStarting: Bool { updates?.isEmpty == true }
  }
  let channel: String
  var previewUntil: Date?
}

struct ActivitySnapshot: Codable, Equatable {
  let working: Int
  let completed: Int?
  let failed: Int
  let waiting: Int
  let at: Int?
  let rows: [PushRow]

  init(_ alert: PushAlert) {
    rows = alert.rows ?? []
    at = alert.at
    working = alert.working ?? 0
    waiting = alert.waiting ?? 0
    completed = alert.completed ?? rows.filter { $0.status == "completed" }.count
    failed = alert.failed ?? rows.filter { $0.status == "failed" }.count
  }
}

struct ActivityRecord: Codable {
  var recipient: PushRecipient
  let channel: String
  var preview: ActivitySnapshot?
  let previewOnly: Bool

  private struct Legacy: Codable { let channel: String }
  private enum Keys: String, CodingKey { case recipient, channel, snapshot, preview, previewOnly }

  init(recipient: PushRecipient, channel: String, preview: ActivitySnapshot? = nil, previewOnly: Bool = false) {
    self.previewOnly = previewOnly
    self.preview = preview
    self.recipient = recipient
    self.channel = channel
  }

  init(from decoder: Decoder) throws {
    let fields = try decoder.container(keyedBy: Keys.self)
    preview = try fields.decodeIfPresent(ActivitySnapshot.self, forKey: .preview)
    previewOnly = try fields.decodeIfPresent(Bool.self, forKey: .previewOnly) ?? false
    recipient = try fields.decode(PushRecipient.self, forKey: .recipient)
    channel = try fields.decodeIfPresent(String.self, forKey: .channel)
      ?? fields.decode(Legacy.self, forKey: .snapshot).channel
  }

  func encode(to encoder: Encoder) throws {
    var fields = encoder.container(keyedBy: Keys.self)
    if previewOnly { try fields.encode(true, forKey: .previewOnly) }
    try fields.encodeIfPresent(preview, forKey: .preview)
    try fields.encode(recipient, forKey: .recipient)
    try fields.encode(channel, forKey: .channel)
  }

  static func open(_ update: ActivityUpdate, channel: String) -> PushEnvelope? {
    PushEnvelope(["eventId": update.eventId, "ciphertext": update.ciphertext], purpose: .activity(channel)) { id in
      let record = try lookup(id)
      guard record.channel == channel else { throw CocoaError(.fileReadCorruptFile) }
      return record.recipient
    }
  }

  private static func directory() throws -> URL {
    guard let group = Bundle.main.infoDictionary?["SupatermActivityGroup"] as? String,
          let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { throw CocoaError(.fileReadNoPermission) }
    return root.appending(path: "Library/Application Support/SupatermActivities", directoryHint: .isDirectory)
  }

  private static func file(_ id: String) throws -> URL {
    guard id.utf8.count == 22, Data(pushEncoded: id)?.pushEncoded == id else {
      throw CocoaError(.fileReadInvalidFileName)
    }
    return try directory().appending(path: id)
  }

  static func all(channel: String? = nil) throws -> [(id: String, record: Self)] {
    do {
      let files = try FileManager.default.contentsOfDirectory(
        at: directory(), includingPropertiesForKeys: nil, options: .skipsHiddenFiles
      )
      return files.compactMap { url in
        guard let record = try? read(url), channel == nil || record.channel == channel else { return nil }
        return (url.lastPathComponent, record)
      }
    } catch CocoaError.fileReadNoSuchFile {
      return []
    }
  }

  static func prune(keeping channel: String?) {
    for (id, record) in (try? all()) ?? [] where record.channel != channel {
      try? delete(id)
    }
  }

  private static func read(_ url: URL) throws -> Self {
    try JSONDecoder().decode(Self.self, from: Data(contentsOf: url))
  }

  static func lookup(_ id: String) throws -> Self {
    try read(file(id))
  }

  func save(_ id: String) throws {
    let url = try Self.file(id)
    var directory = url.deletingLastPathComponent()
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try directory.setResourceValues(values)
    try JSONEncoder().encode(self).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  static func delete(_ id: String) throws {
    try FileManager.default.removeItem(at: file(id))
  }
}
#endif
