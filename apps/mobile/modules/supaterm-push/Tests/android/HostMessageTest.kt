import expo.modules.supatermpush.ALERT_BYTES
import expo.modules.supatermpush.ALERT_KINDS
import expo.modules.supatermpush.COMPLETION_BYTES
import expo.modules.supatermpush.isCompletion
import expo.modules.supatermpush.openPush
import java.io.File
import java.util.Base64
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/** Opens what hosts really send. apps/server/src/push/testing/messages.ts seals these samples. */
fun main(args: Array<String>) {
  val samples = JSONObject(File(args.single()).readText())
  val key = SecretKeySpec(decode(samples.getString("key")), "AES")
  val messages = samples.getJSONArray("messages").map { it as JSONObject }
  check(messages.isNotEmpty())
  messages.filter { it.getString("opens") != "iosCard" }.forEach { message ->
    val opens = message.getString("opens")
    val raw = decode(message.getString("ciphertext"))
    val channel = samples.getString("channel").takeIf { opens == "androidCard" }
    val alert = openPush(raw, message.getString("eventId"), key, channel)
    val size = if (opens == "completion") COMPLETION_BYTES else ALERT_BYTES
    check(raw.size == size && alert.getInt("version") == 1 && reads(opens, alert)) {
      message.getString("name")
    }
  }
  println("Opened every Android message")
}

private fun decode(text: String) = Base64.getUrlDecoder().decode(text)

private fun reads(opens: String, alert: JSONObject) = when (opens) {
  "clear" -> alert.getJSONArray("events").getString(0) == "a".repeat(43)
  "androidCard" -> alert.getString("status") == "approval" && alert.getInt("waiting") == 1 &&
    alert.getLong("revision") > 0 && alert.getString("run") == "run-deploy" &&
    alert.getJSONArray("others").length() == 2
  "completion" -> isCompletion(alert) && isAlert(alert)
  "alert" -> isAlert(alert)
  else -> false
}

private fun isAlert(alert: JSONObject): Boolean {
  val kind = alert.getString("kind")
  return kind in ALERT_KINDS && (kind == "test" || alert.getString("thread") == "Deploy 🚀") &&
    (kind != "batch" || alert.getJSONArray("items").length() == 2)
}
