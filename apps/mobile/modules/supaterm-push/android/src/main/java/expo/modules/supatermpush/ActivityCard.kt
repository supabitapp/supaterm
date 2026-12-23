package expo.modules.supatermpush

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import org.json.JSONObject

private const val STALE_MS = 10 * 60_000L
private const val RESULT_MS = 15 * 60_000L + 5_000L

internal class ActivitySnapshot(alert: JSONObject, metadata: JSONObject, now: Long) {
  val run = alert.getString("run")
  val revision = alert.getLong("revision")
  val expiresAt = alert.getLong("expiresAt") * 1000
  val waiting = alert.getInt("waiting")
  val working = alert.getInt("working")
  private val staleAt = revision + STALE_MS
  private val stale = staleAt <= now

  private val all = buildList {
    add(ActivityRow(alert, metadata, stale))
    alert.optJSONArray("others")?.let { others ->
      for (i in 0 until others.length()) add(ActivityRow(others.getJSONObject(i), metadata, stale))
    }
  }
  val rows = all.filter { !it.result || it.at + RESULT_MS > now }
  val failed = unexpired(alert, "failed")
  val completed = unexpired(alert, "completed")
  val changes = listOf(staleAt) + all.filter { it.result }.map { it.at + RESULT_MS }

  private fun unexpired(alert: JSONObject, status: String): Int {
    val sent = all.count { it.status == status }
    return alert.optInt(status, sent) - sent + rows.count { it.status == status }
  }
}

internal class ActivityRow(val row: JSONObject, val metadata: JSONObject, stale: Boolean) {
  val status = row.getString("status")
  val title = row.getString("thread")
  val project = row.getString("project")
  val at = row.optLong("at")
  val run = row.optString("run")
  val result = status == "completed" || status == "failed"
  val label = if (stale && (status == "working" || status == "starting")) {
    metadata.optString("short_stale", metadata.optString("stale"))
  } else {
    metadata.optString("short_$status", metadata.optString(status))
  }
  fun tint(dark: Boolean) = when (status) {
    "approval" -> if (dark) 0xfffcd34d else 0xffb45309
    "user_input" -> if (dark) 0xffa5b4fc else 0xff4f46e5
    "failed" -> if (dark) 0xfffca5a5 else 0xffdc2626
    "completed" -> if (dark) 0xff6ee7b7 else 0xff047857
    else -> if (dark) 0xffa1a1aa else 0xff52525b
  }.toInt()

  val priority = when (status) {
    "approval", "user_input" -> 0
    "failed" -> 1
    "completed" -> 2
    else -> 3
  }
}

internal class ActivityCard(snapshots: List<ActivitySnapshot>) {
  val rows = snapshots.flatMap { it.rows }
    .sortedWith(compareBy<ActivityRow> { it.priority }.thenByDescending { it.at }).take(5)
  val hero = rows.first()
  private val waiting = snapshots.sumOf { it.waiting }
  private val working = snapshots.sumOf { it.working }
  val active = waiting + working
  private val project = rows.map { it.project }.distinct().singleOrNull()
  private val headlines = listOf(
    Triple("attention", "waiting", waiting + snapshots.sumOf { it.failed }),
    Triple("ready", "short_completed", snapshots.sumOf { it.completed }),
    Triple("active", "working", working)
  ).filter { (_, _, count) -> count > 0 }.map { (key, fallback, count) ->
    hero.metadata.optString("$key$count", "$count " + hero.metadata.optString(fallback))
  }

  val title = if (rows.size == 1) hero.title else headlines.firstOrNull() ?: hero.label
  val subText = if (rows.size > 1) {
    listOfNotNull(project, headlines.getOrNull(1))
      .filter { it.isNotBlank() }.joinToString(" · ")
  } else {
    null
  }

  fun body(dark: Boolean) = SpannableStringBuilder().apply {
    rows.forEachIndexed { index, row ->
      if (index > 0) append("\n")
      val start = length
      append(row.label, StyleSpan(Typeface.BOLD), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      setSpan(ForegroundColorSpan(row.tint(dark)), start, length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      if (rows.size > 1) append(" ").append(row.title)
      if ((rows.size == 1 || project == null) &&
        row.project.isNotBlank()
      ) {
        append(" · ").append(row.project)
      }
    }
  }
}

internal fun Context.renderActivity(
  snapshots: List<ActivitySnapshot>,
  generation: Long,
  now: Long
) {
  val manager = getSystemService(NotificationManager::class.java)
  fun intent(action: String, id: Long) = PendingIntent.getBroadcast(
    this,
    0,
    Intent(this, ActivityDismissed::class.java).apply {
      this.action = action
      data = Uri.parse("activity://$action/$id")
      putExtra("generation", generation)
    },
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  )
  val alarm = getSystemService(AlarmManager::class.java)
  val expiry = intent("expire", 0)
  alarm.cancel(expiry)
  if (snapshots.isEmpty()) {
    manager.cancel("activity", 1)
    return
  }
  val firstExpiry = snapshots.minOf { it.expiresAt }
  val lastExpiry = snapshots.maxOf { it.expiresAt }
  val next = (snapshots.flatMap { it.changes } + firstExpiry.takeIf { it < lastExpiry })
    .filterNotNull().filter { it > now }.minOrNull()
  if (next != null) alarm.setAndAllowWhileIdle(AlarmManager.RTC, next, expiry)
  val card = ActivityCard(snapshots)
  val hero = card.hero
  val name = "thread-activity"
  manager.createNotificationChannel(
    NotificationChannel(name, hero.metadata.getString("live"), NotificationManager.IMPORTANCE_LOW)
  )
  val tap = tapIntent(hero.metadata, hero.row)
  val dismiss = intent("dismiss", generation)
  val dark =
    resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
      Configuration.UI_MODE_NIGHT_YES
  val body = card.body(dark)
  val promoted = Build.VERSION.SDK_INT >= 36 && manager.canPostPromotedNotifications()
  val ongoing = card.active > 0 || promoted
  val builder = Notification.Builder(this, name)
    .setSmallIcon(notificationIcon())
    .setColor(hero.tint(dark)).setColorized(false)
    .setContentTitle(card.title)
    .setSubText(card.subText)
    .setContentText(body.subSequence(0, body.indexOf('\n').takeIf { it >= 0 } ?: body.length))
    .setStyle(Notification.BigTextStyle().bigText(body))
    .setVisibility(Notification.VISIBILITY_PRIVATE)
    .setContentIntent(tap).setDeleteIntent(dismiss)
    .setOnlyAlertOnce(true).setOngoing(ongoing).setShowWhen(false)
    .setTimeoutAfter((lastExpiry - now).coerceAtLeast(1))
  if (ongoing) {
    builder.addThreadAction(hero.metadata, hero.status, tap)
    if (hero.metadata.has("dismiss")) {
      builder.addAction(
        Notification.Action.Builder(null, hero.metadata.getString("dismiss"), dismiss).build()
      )
    }
    if (promoted) {
      builder.setRequestPromotedOngoing(true).setShortCriticalText(hero.label.take(7))
    }
  }
  manager.notify("activity", 1, builder.build())
}
