package expo.modules.supatermpush

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.util.Base64
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import java.security.Key
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec

internal fun openPush(raw: ByteArray, eventId: String, key: Key): JSONObject {
  val cipher = Cipher.getInstance("AES/GCM/NoPadding")
  cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, raw, 16, 12))
  cipher.updateAAD("supaterm-push-v1:$eventId".toByteArray())
  return JSONObject(String(cipher.doFinal(raw, 28, raw.size - 28), Charsets.UTF_8))
}

class PushService : FirebaseMessagingService() {
  override fun onNewToken(token: String) {
    SupatermPushModule.current.get()?.sendEvent("onToken", mapOf("token" to token))
  }

  override fun onMessageReceived(message: RemoteMessage) {
    message.data["challenge"]?.let {
      SupatermPushModule.current.get()?.sendEvent("onChallenge", mapOf("challenge" to it))
      return
    }
    val eventId = message.data["eventId"]
    val ciphertext = message.data["ciphertext"]
    if (eventId != null && ciphertext != null) runCatching { display(eventId, ciphertext) }
  }

  private fun display(eventId: String, ciphertext: String) {
    val manager = getSystemService(NotificationManager::class.java)
    if (!manager.areNotificationsEnabled()) return
    val raw = Base64.decode(ciphertext, ENCODING)
    require(raw.size == 2092 && eventId.length == 43)
    val id = Base64.encodeToString(raw, 0, 16, ENCODING)
    val prefs = pushPrefs()
    val metadata = JSONObject(requireNotNull(prefs.getString(id, null)))
    val key = requireNotNull(keyStore().getKey("push.$id", null))
    val alert = openPush(raw, eventId, key)
    val now = System.currentTimeMillis() / 1000
    val expiry = alert.getLong("expiresAt")
    if (alert.getInt("version") != 1 || expiry <= now || prefs.contains("seen.$eventId")) return
    val kind = alert.getString("kind")
    require(kind in setOf("completed", "failed", "approval", "user_input", "test"))
    val target = metadata.getString("environmentId") to alert.optString("threadId")
    val suppress =
      SupatermPushModule.foreground && SupatermPushModule.visibleThreads.containsKey(target)
    val edit = prefs.edit()
    prefs.all.forEach { (name, value) ->
      if (name.startsWith("seen.") && value is Long && value <= now) edit.remove(name)
    }
    if (edit.putLong("seen.$eventId", expiry).commit() &&
      !suppress
    ) {
      manager.notify(eventId, 0, buildNotification(manager, metadata, alert))
    }
  }

  private fun buildNotification(
    manager: NotificationManager,
    metadata: JSONObject,
    alert: JSONObject
  ): Notification {
    val label = metadata.getString(alert.getString("kind"))
    val channel = "thread-updates"
    manager.createNotificationChannel(
      NotificationChannel(
        channel,
        metadata.getString("channel"),
        NotificationManager.IMPORTANCE_HIGH
      )
    )
    val intent = requireNotNull(packageManager.getLaunchIntentForPackage(packageName))
    if (alert.has("threadId")) {
      val scheme = metadata.getString("scheme")
      intent.action = Intent.ACTION_VIEW
      intent.data = Uri.Builder().scheme(scheme).authority("threads")
        .appendPath(
          metadata.getString("environmentId")
        ).appendPath(alert.getString("threadId")).build()
    }
    val tap = PendingIntent.getActivity(
      this,
      0,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    val body = listOf(label, alert.optString("project"), alert.optString("model")).filter {
      it.isNotBlank()
    }.joinToString(" · ")
    return Notification.Builder(this, channel)
      .setSmallIcon(
        android.R.drawable.stat_notify_chat
      ).setContentTitle(alert.optString("thread", "Supaterm"))
      .setContentText(body).setContentIntent(tap).setAutoCancel(true)
      .setVisibility(Notification.VISIBILITY_PRIVATE).build()
  }
}
