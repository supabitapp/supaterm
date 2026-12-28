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

private const val RESULT_MS = 15 * 60_000L + 5_000L

internal class ActivitySnapshot(alert: JSONObject, val metadata: JSONObject, now: Long) {
  val run = alert.getString("run")
  val expiresAt = alert.getLong("expiresAt") * 1000
  val waiting = alert.getInt("waiting")
  val working = alert.getInt("working")
  private val all = buildList {
    add(ActivityRow(alert, metadata))
    alert.optJSONArray("others")?.let { others ->
      for (i in 0 until others.length()) add(ActivityRow(others.getJSONObject(i), metadata))
    }
  }
  val rows = all.filter { it.waits || (it.status == "failed" && it.at + RESULT_MS > now) }
  val isEmpty = rows.isEmpty() && working == 0
  private val failures = all.filter { it.status == "failed" }
  val failed = alert.optInt("failed", failures.size) - failures.count { it.at + RESULT_MS <= now }
  val changes = failures.map { it.at + RESULT_MS }
}

internal class ActivityRow(val row: JSONObject, val metadata: JSONObject) {
  val status = row.getString("status")
  val title = row.getString("thread")
  val project = row.getString("project")
  val at = row.optLong("at")
  val run = row.optString("run")
  val waits = status == "approval" || status == "user_input"
  val label = metadata.optString("short_$status", metadata.optString(status))
  fun tint(dark: Boolean) = when (status) {
    "approval" -> if (dark) 0xffffb900 else 0xff973c00
    "user_input" -> if (dark) 0xffa3b3ff else 0xff4f39f6
    "failed" -> if (dark) 0xffff6467 else 0xffc10007
    else -> if (dark) 0xffa1a1aa else 0xff52525b
  }.toInt()
}

internal class ActivityCard(snapshots: List<ActivitySnapshot>) {
  val rows = snapshots.flatMap { it.rows }
    .sortedWith(compareByDescending<ActivityRow> { it.waits }.thenByDescending { it.at }).take(5)
  val hero = rows.firstOrNull()
  val metadata = hero?.metadata ?: snapshots.first().metadata
  private val waiting = snapshots.sumOf { it.waiting }
  private val working = snapshots.sumOf { it.working }
  val active = waiting + working
  private val attention = waiting + snapshots.sumOf { it.failed }
  private val project = rows.map { it.project }.distinct().singleOrNull()
  private val work = metadata.optString(
    "active$working",
    "$working " + metadata.optString("working")
  )
  val title = when {
    hero == null -> work
    rows.size == 1 -> hero.title
    else -> metadata.optString("attention$attention", "$attention " + metadata.optString("waiting"))
  }
  val shortCriticalText = hero?.label ?: title
  val subText = listOfNotNull(
    project?.takeIf { rows.size > 1 && it.isNotBlank() },
    work.takeIf { hero != null && working > 0 }
  ).joinToString(" · ").ifEmpty { null }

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
  val metadata = card.metadata
  val name = "thread-activity"
  manager.createNotificationChannel(
    NotificationChannel(name, metadata.getString("live"), NotificationManager.IMPORTANCE_LOW)
  )
  val tap = tapIntent(metadata, hero?.row ?: JSONObject())
  val dismiss = intent("dismiss", generation)
  val dark =
    resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
      Configuration.UI_MODE_NIGHT_YES
  val promoted = Build.VERSION.SDK_INT >= 36 && manager.canPostPromotedNotifications()
  val ongoing = card.active > 0 || promoted
  val builder = Notification.Builder(this, name)
    .setSmallIcon(notificationIcon())
    .setContentTitle(card.title)
    .setSubText(card.subText)
    .setVisibility(Notification.VISIBILITY_PRIVATE)
    .setContentIntent(tap).setDeleteIntent(dismiss)
    .setOnlyAlertOnce(true).setOngoing(ongoing).setShowWhen(false)
    .setTimeoutAfter((lastExpiry - now).coerceAtLeast(1))
  if (hero != null) {
    val body = card.body(dark)
    builder.setColor(hero.tint(dark)).setColorized(false)
      .setContentText(body.subSequence(0, body.indexOf('\n').takeIf { it >= 0 } ?: body.length))
      .setStyle(Notification.BigTextStyle().bigText(body))
    if (ongoing) builder.addThreadAction(metadata, hero.status, tap)
  }
  if (ongoing) {
    if (metadata.has("dismiss")) {
      builder.addAction(
        Notification.Action.Builder(null, metadata.getString("dismiss"), dismiss).build()
      )
    }
    if (promoted) {
      builder.setRequestPromotedOngoing(true).setShortCriticalText(card.shortCriticalText)
    }
  }
  manager.notify("activity", 1, builder.build())
}
