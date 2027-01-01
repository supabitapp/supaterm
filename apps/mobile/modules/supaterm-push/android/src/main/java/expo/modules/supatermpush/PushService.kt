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
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest

internal fun threadAlertTag(environment: String, thread: String): String {
  val target = "${environment.length}:$environment$thread".toByteArray()
  return Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(target), ENCODING)
}

private const val EVENT_ID = "supaterm.eventId"
private const val MAX_MORE_COMPLETIONS = 4

// Longer than the gateway can still repeat an alert.
private const val UNREADABLE_SECONDS = 600L

internal fun Context.dismissAlerts(environment: String, events: Set<String>) {
  synchronized(ActivityDismissed::class.java) {
    markCleared(events)
    val manager = getSystemService(NotificationManager::class.java)
    val group = "threads.$environment"
    val (read, unread) = manager.activeNotifications
      .filter { it.id == 0 && it.notification.group == group }
      .partition { it.notification.extras.getString(EVENT_ID) in events }
    read.forEach { manager.cancel(it.tag, it.id) }
    if (unread.isEmpty()) manager.cancel(environment, 2)
    refreshCompletions()
  }
}

private class Push(
  val id: String,
  val eventId: String,
  val metadata: JSONObject,
  val alert: JSONObject,
  val completion: Boolean
) {
  val environment: String = metadata.getString("environmentId")
  val kind: String = alert.getString("kind")
  val thread: String = alert.optString("threadId")
  val batch = kind == "batch"
  val tag = when {
    // A delayed completion must never replace a newer batch of approvals.
    batch && completion -> eventId
    batch -> "batch.$environment"
    thread.isEmpty() -> eventId
    else -> threadAlertTag(environment, thread)
  }
}

private fun completionEnvelopes(json: String): List<Pair<String, String>> {
  val entries = JSONArray(json)
  return (0 until minOf(entries.length(), MAX_MORE_COMPLETIONS)).mapNotNull { index ->
    entries.optJSONObject(index)?.let { it.optString("eventId") to it.optString("ciphertext") }
  }
}

class PushService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    remoteMessage.data["challenge"]?.let {
      SupatermPushModule.current.get()?.sendEvent("onChallenge", mapOf("challenge" to it))
      return
    }
    val eventId = remoteMessage.data["eventId"]
    val ciphertext = remoteMessage.data["ciphertext"]
    if (eventId != null && ciphertext != null) {
      // The gateway sends alerts at high priority and everything silent at normal priority.
      val silent = remoteMessage.originalPriority != RemoteMessage.PRIORITY_HIGH
      runCatching { receive(eventId, ciphertext, remoteMessage.data, silent) }
    }
  }

  private fun receive(
    eventId: String,
    ciphertext: String,
    data: Map<String, String>,
    silent: Boolean
  ) {
    val channel = data["channel"]
    if (channel != null) {
      val push = open(eventId, ciphertext, channel) ?: return
      recordActivity(push.id, channel, push.alert, eventId, ciphertext)
      return
    }
    val more = data["moreCompletions"]
      ?.let { runCatching { completionEnvelopes(it) }.getOrNull() }.orEmpty()
    display(listOf(eventId to ciphertext) + more, silent)
  }

  private fun display(envelopes: List<Pair<String, String>>, silent: Boolean) {
    val manager = getSystemService(NotificationManager::class.java)
    require(manager.areNotificationsEnabled())
    val combined = envelopes.size > 1
    synchronized(ActivityDismissed::class.java) {
      val opened = envelopes.map { (eventId, ciphertext) ->
        runCatching {
          open(eventId, ciphertext)?.takeIf { (it.completion || !combined) && admit(it) }
        }
      }
      val pushes = opened.mapNotNull { it.getOrNull() }
      when {
        pushes.size > 1 -> showCompletions(manager, pushes)
        pushes.size == 1 -> showAlert(manager, pushes.first())
        !silent && opened.all { it.isFailure } -> showUnreadable(manager, envelopes.first())
      }
    }
  }

  /** Null when nothing is left to show. Throws when this build cannot read the message. */
  private fun open(eventId: String, ciphertext: String, channel: String? = null): Push? {
    val raw = Base64.decode(ciphertext, ENCODING)
    val completion = channel == null && raw.size == COMPLETION_BYTES
    require((completion || raw.size == ALERT_BYTES) && eventId.length == 43)
    val id = Base64.encodeToString(raw, 0, 16, ENCODING)
    val prefs = pushPrefs()
    val metadata = JSONObject(prefs.getString(id, null) ?: return null)
    if (prefs.contains("seen.$eventId") || wasCleared(eventId)) return null
    val key = requireNotNull(keyStore().getKey("push.$id", null))
    val alert = openPush(raw, eventId, key, channel)
    val now = System.currentTimeMillis() / 1000
    if (alert.getLong("expiresAt") <= now) return null
    require(alert.getInt("version") == 1 && (!completion || isCompletion(alert)))
    return Push(id, eventId, metadata, alert, completion)
  }

  private fun admit(push: Push): Boolean {
    if (push.kind == "clear") {
      val events = push.alert.getJSONArray("events")
      dismissAlerts(push.environment, (0 until events.length()).map(events::getString).toSet())
      return false
    }
    require(push.kind in ALERT_KINDS)
    val claimed = claimAlert(push.tag, push.eventId, push.alert, System.currentTimeMillis() / 1000)
    val visible = !push.batch && SupatermPushModule.foreground &&
      SupatermPushModule.visibleThreads.containsKey(push.environment to push.thread)
    if (claimed && visible) {
      removeThreadAlert(getSystemService(NotificationManager::class.java), push)
    }
    return claimed && !visible
  }

  private fun removeThreadAlert(manager: NotificationManager, push: Push) {
    manager.cancel(push.tag, 0)
    updateSummary(manager, push.environment, push.metadata, push.tag, true)
  }

  private fun showAlert(manager: NotificationManager, push: Push) {
    val notification = buildNotification(manager, push)
    manager.notify(push.tag, 0, notification)
    if (coversCard(manager, push.alert, notification)) recordCoveredResult(push.id, push.alert)
    if (push.thread.isNotEmpty()) {
      updateSummary(manager, push.environment, push.metadata, push.tag, false)
    }
  }

  /** Matches the fallback iOS shows, for alerts only a newer app can read. */
  private fun showUnreadable(manager: NotificationManager, envelope: Pair<String, String>) {
    val (eventId, ciphertext) = envelope
    val id = Base64.encodeToString(Base64.decode(ciphertext, ENCODING), 0, 16, ENCODING)
    val metadata = JSONObject(pushPrefs().getString(id, null) ?: return)
    val now = System.currentTimeMillis() / 1000
    val claim = JSONObject().put("expiresAt", now + UNREADABLE_SECONDS)
    if (!claimAlert(eventId, eventId, claim, now)) return
    val environment = metadata.getString("environmentId")
    val notification = alertBuilder(manager, metadata, completed = false)
      .setGroup("threads.$environment")
      .addExtras(Bundle().apply { putString(EVENT_ID, eventId) })
      .setSmallIcon(notificationIcon()).apply { notificationColor()?.let { setColor(it) } }
      .setContentTitle("Supaterm")
      .setContentText(metadata.optString("update", "You have an update"))
      .setContentIntent(tapIntent(metadata, JSONObject())).setAutoCancel(true)
      .setVisibility(Notification.VISIBILITY_PRIVATE).build()
    manager.notify(eventId, 0, notification)
    updateSummary(manager, environment, metadata, eventId, false)
  }

  private fun showCompletions(manager: NotificationManager, pushes: List<Push>) {
    pushes.filter { !it.batch }.forEach { removeThreadAlert(manager, it) }
    val notification = notifyCompletions(
      pushes.first().eventId,
      pushes.first().metadata,
      pushes.map { Completion(it.environment, it.eventId, it.alert) }
    )
    pushes.filter { coversCard(manager, it.alert, notification) }
      .forEach { recordCoveredResult(it.id, it.alert) }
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
        if ((name.startsWith("seen.") || name.startsWith(CLEARED)) && value <= now) {
          edit.remove(name)
        }
      }
    }
    if (occurredAt > 0) edit.putLong("latest.$tag", occurredAt)
    return edit.putLong("seen.$eventId", alert.getLong("expiresAt")).commit()
  }

  private fun buildNotification(manager: NotificationManager, push: Push): Notification {
    val metadata = push.metadata
    val alert = push.alert
    val kind = push.kind
    val label = metadata.getString(kind)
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

    val completed = push.completion || kind == "completed" || kind == "test" ||
      (
        items != null && items.length() == alert.optInt("count") &&
          (0 until items.length()).all { items.getJSONArray(it).getString(0) == "completed" }
        )
    val builder = alertBuilder(manager, metadata, completed)
    if (alert.has("threadId")) {
      builder.setGroup("threads.${push.environment}")
      if (items == null) builder.addThreadAction(metadata, kind, tap)
    }
    return builder
      .addExtras(Bundle().apply { putString(EVENT_ID, push.eventId) })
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

@Suppress("DEPRECATION")
internal fun Context.alertBuilder(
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
