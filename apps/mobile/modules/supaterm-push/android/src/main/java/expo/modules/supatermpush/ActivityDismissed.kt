package expo.modules.supatermpush

import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

internal fun Context.setActivityChannel(id: String, channel: String?) {
  synchronized(ActivityDismissed::class.java) {
    val prefs = pushPrefs()
    if (channel != null && channel == prefs.getString("activity.$id", null)) return
    check(
      prefs.edit().putString(
        "activity.$id",
        channel
      ).remove("revision.$id").remove("dismissed.$id").commit()
    )
    getSystemService(NotificationManager::class.java).cancel(id, 1)
  }
}

class ActivityDismissed : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.data?.lastPathSegment ?: return
    val run = intent.getStringExtra("run")
    val channel = intent.getStringExtra("channel")
    if (channel == null || run == null ||
      System.currentTimeMillis() >= intent.getLongExtra("expiresAt", 0L)
    ) {
      return
    }
    synchronized(ActivityDismissed::class.java) {
      val prefs = context.pushPrefs()
      if (prefs.getString("activity.$id", null) == channel &&
        prefs.getLong("revision.$id", 0L) == intent.getLongExtra("revision", -1L)
      ) {
        prefs.edit().putString("dismissed.$id", run).apply()
        context.getSystemService(NotificationManager::class.java).cancel(id, 1)
      }
    }
  }
}
