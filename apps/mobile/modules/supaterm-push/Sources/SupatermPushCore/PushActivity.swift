#if os(iOS)
import ActivityKit

struct PushActivity: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    let eventId: String
    let ciphertext: String
  }
  let keyId: String
  let channel: String
}
#endif
