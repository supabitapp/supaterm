package expo.modules.supatermpush

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Base64
import org.json.JSONObject

internal fun Context.setActivityChannel(id: String, channel: String?) {
  synchronized(ActivityDismissed::class.java) {
    val prefs = pushPrefs()
    if (channel == prefs.getString("activity.$id", null)) return
    check(
      prefs.edit().putString("activity.$id", channel)
        .remove("revision.$id").remove("dismissed.$id").remove("snapshot.$id").commit()
    )
    refreshActivity()
  }
}

internal fun Context.recordActivity(
  id: String,
  channel: String,
  alert: JSONObject,
  eventId: String,
  ciphertext: String
) {
  synchronized(ActivityDismissed::class.java) {
    val prefs = pushPrefs()
    val revision = alert.getLong("revision")
    if (prefs.getString("activity.$id", null) != channel ||
      prefs.getLong("revision.$id", 0) >= revision
    ) {
      return
    }
    val edit = prefs.edit().putLong("revision.$id", revision)
    when (alert.getString("kind")) {
      "end" -> edit.remove("dismissed.$id").remove("snapshot.$id")
      "update" -> edit.putString("snapshot.$id", "$eventId.$ciphertext")
      else -> return
    }
    check(edit.commit())
    refreshActivity()
  }
}

internal fun Context.recordCoveredResult(id: String, alert: JSONObject) {
  synchronized(ActivityDismissed::class.java) {
    val cover = listOf(alert.getString("threadId"), alert.getString("run"), alert.getString("kind"))
    val until = System.currentTimeMillis() + RESULT_COVER_MS
    check(pushPrefs().edit().putString("covered.$id", cover.joinToString("|") + "|$until").commit())
    refreshActivity()
  }
}

private const val RESULT_COVER_MS = 15 * 60_000L

private fun Context.covers(id: String, row: ActivityRow, now: Long): Boolean {
  val parts = pushPrefs().getString("covered.$id", null)?.split("|") ?: return false
  return parts.size == 4 && (parts[3].toLongOrNull() ?: 0) > now &&
    parts.take(3) == listOf(row.row.getString("threadId"), row.run, row.status)
}

internal fun Context.refreshActivity(dismiss: Boolean = false) {
  if (Build.VERSION.SDK_INT < 26) return
  val prefs = pushPrefs()
  val now = System.currentTimeMillis()
  val edit = prefs.edit()
  val owners = mutableMapOf<ActivitySnapshot, String>()
  val snapshots = prefs.all.mapNotNull { (name, value) ->
    if (!name.startsWith("snapshot.") || value !is String) return@mapNotNull null
    val id = name.removePrefix("snapshot.")
    val snapshot = runCatching {
      val channel = requireNotNull(prefs.getString("activity.$id", null))
      val key = requireNotNull(keyStore().getKey("push.$id", null))
      val raw = Base64.decode(value.substringAfter('.'), ENCODING)
      val alert = openPush(raw, value.substringBefore('.'), key, channel)
      val metadata = JSONObject(requireNotNull(prefs.getString(id, null)))
      ActivitySnapshot(alert, metadata, now)
    }.getOrNull()
    if (snapshot == null || snapshot.expiresAt <= now ||
      (snapshot.rows.isEmpty() && snapshot.working == 0)
    ) {
      edit.remove(name)
      return@mapNotNull null
    }
    val run = snapshot.run
    if (dismiss) edit.putString("dismissed.$id", run)
    snapshot.takeUnless { dismiss || prefs.getString("dismissed.$id", null) == run }
      ?.also { owners[it] = id }
  }
  val only = snapshots.singleOrNull()?.takeIf { it.working == 0 }?.rows?.singleOrNull()
  val covered = only?.status == "failed" &&
    covers(owners.getValue(snapshots.single()), only, now)
  val generation = prefs.getLong("cardGeneration", 0) + 1
  check(edit.putLong("cardGeneration", generation).commit())
  renderActivity(if (covered) emptyList() else snapshots, generation, now)
}

internal fun Context.clearAlerts(environment: String) {
  synchronized(ActivityDismissed::class.java) {
    val manager = getSystemService(NotificationManager::class.java)
    val prefs = pushPrefs()
    val keys = prefs.all.keys.filter { name ->
      runCatching { JSONObject(prefs.getString(name, null)!!).getString("environmentId") }
        .getOrNull() == environment
    }
    val groups = (keys + environment).map { "threads.$it" }.toSet()
    manager.activeNotifications.filter { it.notification.group in groups }
      .forEach { manager.cancel(it.tag, it.id) }
    (keys + environment).forEach { manager.cancel(it, 2) }
    val edit = prefs.edit()
    keys.forEach { edit.remove("covered.$it") }
    check(edit.commit())
  }
}

class ActivityDismissed : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    synchronized(ActivityDismissed::class.java) {
      if (intent.getLongExtra("generation", -1) !=
        context.pushPrefs().getLong("cardGeneration", 0)
      ) {
        return
      }
      context.refreshActivity(dismiss = intent.action == "dismiss")
    }
  }
}
