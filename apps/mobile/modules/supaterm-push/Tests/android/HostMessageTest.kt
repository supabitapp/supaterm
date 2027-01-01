package expo.modules.supatermpush

import java.io.File
import java.util.Base64
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/** Opens what hosts really send. apps/server/src/push/testing/messages.ts seals these samples. */
fun main(args: Array<String>) {
  val samples = JSONObject(File(args.single()).readText())
  val decoder = Base64.getUrlDecoder()
  val key = SecretKeySpec(decoder.decode(samples.getString("key")), "AES")
  val messages = samples.getJSONArray("messages")
  check(messages.length() > 0)
  for (index in 0 until messages.length()) {
    val message = messages.getJSONObject(index)
    val name = message.getString("name")
    val opens = message.getString("opens")
    if (opens == "iosCard") continue
    val raw = decoder.decode(message.getString("ciphertext"))
    check(raw.size == if (opens == "completion") COMPLETION_BYTES else ALERT_BYTES) { name }
    val channel = samples.getString("channel").takeIf { opens == "androidCard" }
    val alert = openPush(raw, message.getString("eventId"), key, channel)
    check(alert.getInt("version") == 1 && alert.getLong("expiresAt") > 0) { name }
    val kind = alert.getString("kind")
    when (opens) {
      "clear" -> check(alert.getJSONArray("events").getString(0) == "a".repeat(43)) { name }
      "androidCard" -> {
        check(alert.getString("status") == "approval" && alert.getInt("waiting") == 1) { name }
        check(alert.getLong("revision") > 0 && alert.getString("run") == "run-deploy") { name }
        check(alert.getJSONArray("others").length() == 2) { name }
      }
      "alert", "completion" -> {
        check(kind in ALERT_KINDS) { name }
        check(opens != "completion" || isCompletion(alert)) { name }
        if (kind != "test") check(alert.getString("thread") == "Deploy 🚀") { name }
        if (kind == "batch") check(alert.getJSONArray("items").length() == 2) { name }
      }
      else -> error("No test opens $name")
    }
  }
  println("Opened every Android message")
}
