package expo.modules.supatermpush

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Base64
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.notifications.presentation.builders.ExpoNotificationBuilder
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject
import java.security.Key
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec

internal fun threadAlertTag(environment: String, thread: String): String {
  val target = "${environment.length}:$environment$thread".toByteArray()
  return Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(target), ENCODING)
}

private const val EVENT_ID = "supaterm.eventId"

internal fun Context.dismissAlerts(environment: String, events: Set<String>) {
  val manager = getSystemService(NotificationManager::class.java)
  val group = "threads.$environment"
  val (read, unread) = manager.activeNotifications
    .filter { it.id == 0 && it.notification.group == group }
    .partition { it.notification.extras.getString(EVENT_ID) in events }
  read.forEach { manager.cancel(it.tag, it.id) }
  if (unread.isEmpty()) manager.cancel(environment, 2)
}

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

class PushService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    remoteMessage.data["challenge"]?.let {
      SupatermPushModule.current.get()?.sendEvent("onChallenge", mapOf("challenge" to it))
      return
    }
    val eventId = remoteMessage.data["eventId"]
    val ciphertext = remoteMessage.data["ciphertext"]
    if (eventId != null &&
      ciphertext != null
    ) {
      runCatching { display(eventId, ciphertext, remoteMessage.data["channel"]) }
    }
  }

  private fun display(eventId: String, ciphertext: String, channel: String?) {
    val manager = getSystemService(NotificationManager::class.java)
    require(manager.areNotificationsEnabled() || channel != null)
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
      recordActivity(id, channel, alert, eventId, ciphertext)
      return
    }
    if (kind == "clear") {
      val events = alert.getJSONArray("events")
      val environment = metadata.getString("environmentId")
      dismissAlerts(environment, (0 until events.length()).map(events::getString).toSet())
      return
    }
    require(kind in setOf("completed", "failed", "approval", "user_input", "test", "batch"))
    showAlert(id, metadata, alert, eventId)
  }

  private fun showAlert(id: String, metadata: JSONObject, alert: JSONObject, eventId: String) {
    val manager = getSystemService(NotificationManager::class.java)
    val now = System.currentTimeMillis() / 1000
    val environment = metadata.getString("environmentId")
    val thread = alert.optString("threadId")
    val batch = alert.getString("kind") == "batch"
    val suppress = !batch && SupatermPushModule.foreground &&
      SupatermPushModule.visibleThreads.containsKey(environment to thread)
    val tag = when {
      batch -> "batch.$environment"
      thread.isEmpty() -> eventId
      else -> threadAlertTag(environment, thread)
    }
    if (!claimAlert(tag, eventId, alert, now)) return
    if (suppress) {
      manager.cancel(tag, 0)
    } else {
      val notification = buildNotification(manager, metadata, alert, eventId)
      manager.notify(tag, 0, notification)
      if (coversCard(manager, alert, notification)) recordCoveredResult(id, alert)
    }
    if (thread.isNotEmpty()) updateSummary(manager, environment, metadata, tag, suppress)
  }

  private fun coversCard(
    manager: NotificationManager,
    alert: JSONObject,
    notification: Notification
  ) =
    alert.has("run") && alert.getString("kind") in setOf("completed", "failed") &&
      manager.areNotificationsEnabled() &&
      (
        Build.VERSION.SDK_INT < 26 ||
          manager.getNotificationChannel(notification.channelId)?.importance !=
          NotificationManager.IMPORTANCE_NONE
        )

  private fun claimAlert(tag: String, eventId: String, alert: JSONObject, now: Long): Boolean {
    val prefs = pushPrefs()
    val occurredAt = alert.optLong("occurredAt")
    val edit = prefs.edit()
    val latest = prefs.getLong("latest.$tag", 0L)
    if (occurredAt > 0 && occurredAt < latest) return false
    prefs.all.forEach { (name, value) ->
      if (value is Long) {
        if (name.startsWith("latest.") && value < (now - 300) * 1000) edit.remove(name)
        if (name.startsWith("seen.") && value <= now) edit.remove(name)
      }
    }
    if (occurredAt > 0) edit.putLong("latest.$tag", occurredAt)
    return edit.putLong("seen.$eventId", alert.getLong("expiresAt")).commit()
  }

  @Suppress("DEPRECATION")
  private fun alertBuilder(
    manager: NotificationManager,
    metadata: JSONObject,
    completed: Boolean
  ): Notification.Builder {
    val sound = if (completed) "glass_completion" else "glass_input"
    val uri = Uri.parse("android.resource://$packageName/raw/$sound")
    if (Build.VERSION.SDK_INT < 26) return Notification.Builder(this).setSound(uri)

    // Keep using the original channel on upgrades, including its user-selected sound or mute.
    val legacy = manager.getNotificationChannel("thread-updates")
    val channel = if (completed) "thread-completed" else "thread-attention"
    if (legacy == null) {
      val label = if (completed) "completed" else "waiting"
      val name = metadata.optString(label, metadata.getString("channel"))
      val attributes =
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build()
      manager.createNotificationChannel(
        NotificationChannel(channel, name, NotificationManager.IMPORTANCE_HIGH).apply {
          setSound(uri, attributes)
        }
      )
    }
    return Notification.Builder(this, legacy?.id ?: channel)
  }

  private fun buildNotification(
    manager: NotificationManager,
    metadata: JSONObject,
    alert: JSONObject,
    eventId: String
  ): Notification {
    val kind = alert.getString("kind")
    val label = metadata.getString(kind)
    val environment = metadata.getString("environmentId")
    val tap = tapIntent(metadata, alert)
    val items = alert.optJSONArray("items")
    val lines = items?.let { list ->
      (0 until list.length()).map { index ->
        val item = list.getJSONArray(index)
        val status = item.getString(0)
        listOf(metadata.optString("short_$status", metadata.optString(status)), item.getString(2))
          .filter { it.isNotBlank() }.joinToString(" · ")
      }
    }
    val body = lines?.joinToString("\n")
      ?: listOf(label, alert.optString("project"), alert.optString("model")).filter {
        it.isNotBlank()
      }.joinToString(" · ")
    val title = if (items != null) {
      metadata.optString("batch${alert.optInt("count", items.length())}", label)
    } else {
      alert.optString("thread", "Supaterm")
    }

    val completed = kind == "completed" || kind == "test" ||
      (
        items != null && items.length() == alert.optInt("count") &&
          (0 until items.length()).all { items.getJSONArray(it).getString(0) == "completed" }
        )
    val builder = alertBuilder(manager, metadata, completed)
    if (alert.has("threadId")) {
      builder.setGroup("threads.$environment")
      if (items == null) builder.addThreadAction(metadata, kind, tap)
    }
    return builder
      .addExtras(Bundle().apply { putString(EVENT_ID, eventId) })
      .setStyle(Notification.BigTextStyle().bigText(body))
      .setSmallIcon(notificationIcon()).apply { notificationColor()?.let { setColor(it) } }
      .setContentTitle(title)
      .setContentText(body).setContentIntent(tap).setAutoCancel(true)
      .setVisibility(Notification.VISIBILITY_PRIVATE).build()
  }

  private fun updateSummary(
    manager: NotificationManager,
    environment: String,
    metadata: JSONObject,
    tag: String,
    suppressed: Boolean
  ) {
    val group = "threads.$environment"
    val remaining = manager.activeNotifications.firstOrNull {
      it.id == 0 && it.notification.group == group && it.tag != tag
    }
    if (remaining == null && suppressed) manager.cancel(environment, 2)
    if (remaining == null || suppressed) return
    @Suppress("DEPRECATION")
    val summary = if (Build.VERSION.SDK_INT >= 26) {
      Notification.Builder(this, remaining.notification.channelId)
        .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
    } else {
      Notification.Builder(this).setPriority(Notification.PRIORITY_LOW).setSound(null)
    }
    manager.notify(
      environment,
      2,
      summary.setGroup(group).setGroupSummary(true).setOnlyAlertOnce(true)
        .setContentTitle(metadata.getString("channel"))
        .setSmallIcon(notificationIcon()).apply { notificationColor()?.let { setColor(it) } }
        .setVisibility(Notification.VISIBILITY_PRIVATE).build()
    )
  }
}

// The bolt and its channel's colour, which the notifications config plugin records in the manifest.
private fun Context.notificationResource(key: String): Int =
  packageManager.getApplicationInfo(packageName, PackageManager.GET_META_DATA)
    .metaData?.getInt(key, 0) ?: 0

internal fun Context.notificationIcon(): Int =
  notificationResource(ExpoNotificationBuilder.META_DATA_DEFAULT_ICON_KEY).takeIf { it != 0 }
    ?: android.R.drawable.stat_notify_chat

internal fun Context.notificationColor(): Int? =
  notificationResource(ExpoNotificationBuilder.META_DATA_DEFAULT_COLOR_KEY).takeIf { it != 0 }
    ?.let { getColor(it) }

internal fun Context.tapIntent(metadata: JSONObject, alert: JSONObject): PendingIntent {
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

internal fun Notification.Builder.addThreadAction(
  metadata: JSONObject,
  status: String,
  tap: PendingIntent
) {
  val action = when (status) {
    "approval" -> "review"
    "user_input" -> "answer"
    else -> "open"
  }
  if (metadata.has(action)) {
    addAction(Notification.Action.Builder(null, metadata.getString(action), tap).build())
  }
}
