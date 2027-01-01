package expo.modules.supatermpush

import java.security.Key
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

// Keep this file free of Android APIs. scripts/test-android.sh runs it on a plain JVM.
internal const val ALERT_BYTES = 2092
internal const val COMPLETION_BYTES = 508
internal val ALERT_KINDS =
  setOf("completed", "failed", "approval", "user_input", "test", "batch")

internal fun openPush(
  raw: ByteArray,
  eventId: String,
  key: Key,
  channel: String? = null
): JSONObject {
  val cipher = Cipher.getInstance("AES/GCM/NoPadding")
  cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, raw, 16, 12))
  val prefix = when {
    channel != null -> "supaterm-live-v1:$channel:"
    raw.size == COMPLETION_BYTES -> "supaterm-completion-v1:"
    else -> "supaterm-push-v1:"
  }
  cipher.updateAAD((prefix + eventId).toByteArray())
  return JSONObject(String(cipher.doFinal(raw, 28, raw.size - 28), Charsets.UTF_8))
}

internal fun isCompletion(alert: JSONObject): Boolean {
  val items = alert.optJSONArray("items")
  val finished = when (alert.getString("kind")) {
    "completed" -> true
    "batch" -> items != null && items.length() in 1..alert.getInt("count") &&
      (0 until items.length()).all {
        val item = items.getJSONArray(it)
        item.getString(0) == "completed" && !item.isNull(2)
      }
    else -> false
  }
  return finished && alert.getString("threadId").isNotEmpty()
}
