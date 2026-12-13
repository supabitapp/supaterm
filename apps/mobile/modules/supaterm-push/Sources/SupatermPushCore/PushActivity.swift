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
  }
  let channel: String
}

struct WidgetSnapshot: Codable {
  static let kind = "AgentActivity"
  let channel: String
  let state: ActivityUpdate?

  var push: PushEnvelope? {
    guard let state else { return nil }
    return PushEnvelope(["eventId": state.eventId, "ciphertext": state.ciphertext], purpose: .activity(channel)) { id in
      let record = try ActivityRecord.lookup(id)
      guard record.snapshot.channel == channel else { throw CocoaError(.fileReadCorruptFile) }
      return record.recipient
    }
  }

  static func latest() throws -> [Self] {
    try ActivityRecord.all().map { $0.record.snapshot }
  }
}

struct ActivityRecord: Codable {
  let recipient: PushRecipient
  let snapshot: WidgetSnapshot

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

  static func all() throws -> [(url: URL, record: Self)] {
    do {
      let files = try FileManager.default.contentsOfDirectory(
        at: directory(), includingPropertiesForKeys: nil, options: .skipsHiddenFiles
      )
      return files.compactMap { url in (try? read(url)).map { (url, $0) } }
    } catch CocoaError.fileReadNoSuchFile {
      return []
    }
  }

  static func prune(keeping channels: Set<String>) {
    for (url, record) in (try? all()) ?? [] where !channels.contains(record.snapshot.channel) {
      try? FileManager.default.removeItem(at: url)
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
