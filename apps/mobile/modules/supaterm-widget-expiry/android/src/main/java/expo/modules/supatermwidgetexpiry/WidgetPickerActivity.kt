package expo.modules.supatermwidgetexpiry

import android.app.Activity
import android.app.AlertDialog
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.os.Bundle
import org.json.JSONObject

class WidgetPickerActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setResult(RESULT_CANCELED)
    val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
    val provider = ComponentName(packageName, "$packageName.HomeWidgetProvider")
    if (AppWidgetManager.getInstance(this).getAppWidgetInfo(id)?.provider != provider) {
      finish()
      return
    }
    val storage = getSharedPreferences("expo.modules.widgets", MODE_PRIVATE)
    val snapshot = runCatching {
      JSONObject(storage.getString("__expo_widgets_HomeWidget_props", null) ?: "{}")
    }.getOrDefault(JSONObject())
    val widgets = snapshot.optJSONObject("widgets") ?: JSONObject()
    val choices = widgets.keys().asSequence().map { key ->
      val widget = widgets.getJSONObject(key)
      key to "${widget.optString("title")}\n${widget.optString("environment")}"
    }.sortedBy { it.second }.toList()
    val picker = AlertDialog.Builder(this)
      .setTitle(snapshot.optString("choose", "Choose a widget"))
      .setNegativeButton(android.R.string.cancel, null)
      .setOnDismissListener { finish() }
    if (choices.isEmpty()) {
      picker.setMessage(snapshot.optString("empty", "Open Supaterm to sync your widgets."))
    } else {
      picker.setItems(choices.map { it.second }.toTypedArray()) { _, index ->
        storage.edit().putString("__expo_widgets_HomeWidget_selection_$id", choices[index].first).apply()
        sendBroadcast(Intent("expo.modules.widgets.RELOAD")
          .setComponent(provider)
          .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, intArrayOf(id)))
        setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id))
      }
    }
    picker.show()
  }
}
