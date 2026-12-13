package expo.modules.supatermpush

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.util.Base64
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import java.security.Key
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec

internal fun openPush(
  raw: ByteArray,
  eventId: String,
  key: Key,
  channel: String? = null
): JSONObject {
  val cipher = Cipher.getInstance("AES/GCM/NoPadding")
  cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, raw, 16, 12))
  val prefix = if (channel == null) "supaterm-push-v1:" else "supaterm-live-v1:$channel:"
  cipher.updateAAD((prefix + eventId).toByteArray())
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
    if (eventId != null &&
      ciphertext != null
    ) {
      runCatching { display(eventId, ciphertext, message.data["channel"]) }
    }
  }

  private fun display(eventId: String, ciphertext: String, channel: String?) {
    val manager = getSystemService(NotificationManager::class.java)
    if (!manager.areNotificationsEnabled() && channel == null) return
    val raw = Base64.decode(ciphertext, ENCODING)
    require(raw.size == 2092 && eventId.length == 43)
    val id = Base64.encodeToString(raw, 0, 16, ENCODING)
    val prefs = pushPrefs()
    val metadata = JSONObject(requireNotNull(prefs.getString(id, null)))
    val key = requireNotNull(keyStore().getKey("push.$id", null))
    val alert = openPush(raw, eventId, key, channel)
    val now = System.currentTimeMillis() / 1000
    val expiry = alert.getLong("expiresAt")
    require(alert.getInt("version") == 1 && expiry > now)
    require(!prefs.contains("seen.$eventId"))
    val kind = alert.getString("kind")
    if (channel != null) {
      displayActivity(id, channel, alert, metadata, manager)
      return
    }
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
    if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(
        NotificationChannel(
          channel,
          metadata.getString("channel"),
          NotificationManager.IMPORTANCE_HIGH
        )
      )
    }
    val tap = tapIntent(metadata, alert)
    val body = listOf(label, alert.optString("project"), alert.optString("model")).filter {
      it.isNotBlank()
    }.joinToString(" · ")

    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >=
      26
    ) {
      Notification.Builder(this, channel)
    } else {
      Notification.Builder(this)
    }
    return builder
      .setSmallIcon(
        android.R.drawable.stat_notify_chat
      ).setContentTitle(alert.optString("thread", "Supaterm"))
      .setContentText(body).setContentIntent(tap).setAutoCancel(true)
      .setVisibility(Notification.VISIBILITY_PRIVATE).build()
  }

  private fun tapIntent(metadata: JSONObject, alert: JSONObject): PendingIntent {
    val intent = requireNotNull(packageManager.getLaunchIntentForPackage(packageName))
    if (alert.has("threadId")) {
      val scheme = metadata.getString("scheme")
      intent.action = Intent.ACTION_VIEW
      intent.data = Uri.Builder().scheme(scheme).authority("threads")
        .appendPath(
          metadata.getString("environmentId")
        ).appendPath(alert.getString("threadId")).build()
    }
    return PendingIntent.getActivity(
      this,
      0,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun displayActivity(
    id: String,
    channel: String,
    alert: JSONObject,
    metadata: JSONObject,
    manager: NotificationManager
  ) {
    if (Build.VERSION.SDK_INT < 26) return
    synchronized(ActivityDismissed::class.java) {
      val prefs = pushPrefs()
      val revision = alert.getLong("revision")
      if (prefs.getString("activity.$id", null) != channel ||
        prefs.getLong("revision.$id", 0) >= revision
      ) {
        return@synchronized
      }
      val edit = prefs.edit().putLong("revision.$id", revision)
      if (alert.getString("kind") == "end") {
        edit.remove("dismissed.$id").commit()
        manager.cancel(id, 1)
        return@synchronized
      }
      require(alert.getString("kind") == "update")
      val run = alert.getString("run")
      check(edit.commit())
      if (prefs.getString("dismissed.$id", null) == run) {
        manager.cancel(id, 1)
        return@synchronized
      }
      val waiting = alert.getInt("waiting")
      val working = alert.getInt("working")
      val name = "thread-activity"
      manager.createNotificationChannel(
        NotificationChannel(name, metadata.getString("live"), NotificationManager.IMPORTANCE_LOW)
      )
      val expiresAt = alert.getLong("expiresAt") * 1000
      val dismiss = Intent(this, ActivityDismissed::class.java).apply {
        data = Uri.Builder().scheme("activity").authority("dismiss")
          .appendPath(revision.toString()).appendPath(id).build()
        putExtra("expiresAt", expiresAt)
        putExtra("revision", revision)
        putExtra("run", run)
        putExtra("channel", channel)
      }
      val body = listOf(
        alert.getString("project"),
        alert.getString("model"),
        metadata.getString("working") + " " + working,
        metadata.getString("waiting") + " " + waiting
      ).filter {
        it.isNotBlank()
      }.joinToString(" · ")
      val builder = Notification.Builder(this, name)
        .setSmallIcon(android.R.drawable.stat_notify_chat)
        .setContentTitle(alert.getString("thread"))
        .setContentText(body)
        .setStyle(Notification.BigTextStyle().bigText(body))
        .setVisibility(Notification.VISIBILITY_PRIVATE)
        .setContentIntent(tapIntent(metadata, alert))
        .setDeleteIntent(
          PendingIntent.getBroadcast(
            this,
            0,
            dismiss,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
          )
        )
        .setOnlyAlertOnce(true).setOngoing(true)
        .setTimeoutAfter(
          (expiresAt - System.currentTimeMillis()).coerceAtLeast(1)
        )
      if (Build.VERSION.SDK_INT >= 36 && waiting > 0 && manager.canPostPromotedNotifications()) {
        builder.setRequestPromotedOngoing(true).setShortCriticalText(waiting.toString())
      }
      manager.notify(id, 1, builder.build())
    }
  }
}
