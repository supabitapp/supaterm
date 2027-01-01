package expo.modules.supatermpush

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.os.Bundle
import org.json.JSONArray
import org.json.JSONObject

internal const val CLEARED = "cleared."
private const val CLEARED_SECONDS = 3600L
private const val COMPLETIONS_ID = 3
private const val COMPLETIONS = "supaterm.completions"
private const val MAX_LINES = 5

internal class Completion(val environment: String, val eventId: String, val alert: JSONObject) {
  constructor(json: JSONObject) : this(
    json.getString("environmentId"),
    json.getString("eventId"),
    json.getJSONObject("alert")
  )

  val count = alert.optInt("count", 1)
  val threads = alert.optJSONArray("items")?.let { items ->
    (0 until items.length()).map { items.getJSONArray(it).getString(2) }
  } ?: listOf(alert.optString("thread", "Supaterm"))

  fun toJson(): JSONObject = JSONObject().put("environmentId", environment)
    .put("eventId", eventId).put("alert", alert)
}

// The gateway holds completions briefly, so a clear can arrive before the alert it names.
internal fun Context.markCleared(events: Collection<String>) {
  val until = System.currentTimeMillis() / 1000 + CLEARED_SECONDS
  val edit = pushPrefs().edit()
  events.forEach { edit.putLong(CLEARED + it, until) }
  check(edit.commit())
}

internal fun Context.wasCleared(eventId: String) = pushPrefs().contains(CLEARED + eventId)

internal fun Context.notifyCompletions(
  tag: String,
  metadata: JSONObject,
  completions: List<Completion>
): Notification {
  val manager = getSystemService(NotificationManager::class.java)
  val first = completions.first()
  val target = JSONObject(metadata.toString()).put("environmentId", first.environment)
  val label = metadata.optString("short_completed", metadata.optString("completed"))
  val body = completions.flatMap { it.threads }.take(MAX_LINES).joinToString("\n") { thread ->
    listOf(label, thread).filter { it.isNotBlank() }.joinToString(" · ")
  }
  val content = JSONObject().put("metadata", metadata)
    .put("completions", JSONArray(completions.map { it.toJson() }))
  val notification = alertBuilder(manager, metadata, completed = true)
    .addExtras(Bundle().apply { putString(COMPLETIONS, content.toString()) })
    .setStyle(Notification.BigTextStyle().bigText(body))
    .setSmallIcon(notificationIcon()).apply { notificationColor()?.let { setColor(it) } }
    .setContentTitle(
      metadata.optString("batch${completions.sumOf { it.count }}", metadata.getString("batch"))
    )
    .setContentText(body).setContentIntent(tapIntent(target, first.alert)).setAutoCancel(true)
    .setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_PRIVATE).build()
  manager.notify(tag, COMPLETIONS_ID, notification)
  return notification
}

internal fun Context.refreshCompletions(removed: String? = null) {
  val manager = getSystemService(NotificationManager::class.java)
  manager.activeNotifications.filter { it.id == COMPLETIONS_ID }.forEach { shown ->
    val content = JSONObject(shown.notification.extras.getString(COMPLETIONS) ?: return@forEach)
    val entries = content.getJSONArray("completions")
    val completions = (0 until entries.length()).map { Completion(entries.getJSONObject(it)) }
    markCleared(completions.filter { it.environment == removed }.map { it.eventId })
    val unread = completions.filterNot { wasCleared(it.eventId) }
    when (unread.size) {
      0 -> manager.cancel(shown.tag, shown.id)
      completions.size -> Unit
      else -> notifyCompletions(shown.tag, content.getJSONObject("metadata"), unread)
    }
  }
}
