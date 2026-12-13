package expo.modules.supatermpush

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

private fun Context.refreshActivity(dismiss: Boolean = false) {
  if (Build.VERSION.SDK_INT < 26) return
  val prefs = pushPrefs()
  val now = System.currentTimeMillis()
  val edit = prefs.edit()
  val snapshots = prefs.all.mapNotNull { (name, value) ->
    if (!name.startsWith("snapshot.") || value !is String) return@mapNotNull null
    val id = name.removePrefix("snapshot.")
    val snapshot = runCatching {
      val channel = requireNotNull(prefs.getString("activity.$id", null))
      val key = requireNotNull(keyStore().getKey("push.$id", null))
      val raw = Base64.decode(value.substringAfter('.'), ENCODING)
      val alert = openPush(raw, value.substringBefore('.'), key, channel)
      val metadata = JSONObject(requireNotNull(prefs.getString(id, null)))
      ActivitySnapshot(alert, metadata)
    }.getOrNull()
    if (snapshot == null || snapshot.expiresAt <= now) {
      edit.remove(name)
      return@mapNotNull null
    }
    val run = snapshot.alert.getString("run")
    if (dismiss) edit.putString("dismissed.$id", run)
    snapshot.takeUnless { dismiss || prefs.getString("dismissed.$id", null) == run }
  }
  val generation = prefs.getLong("cardGeneration", 0) + 1
  check(edit.putLong("cardGeneration", generation).commit())
  renderActivity(snapshots, generation, now)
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
