package expo.modules.supatermwidgetexpiry

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SupatermWidgetExpiryModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SupatermWidgetExpiry")
    Function("homeWidgetSnapshot") {
      appContext.reactContext?.getSharedPreferences("expo.modules.widgets", 0)
        ?.getString("__expo_widgets_HomeWidget_props", null)
    }
    Function("schedule") { name: String, deadlines: List<Double> ->
      val context = appContext.reactContext ?: return@Function
      WidgetExpiryReceiver.schedule(context, name, deadlines.map { it.toLong() }.toLongArray())
    }
    Function("hasInstalledWidget") { name: String ->
      val context = appContext.reactContext ?: appContext.currentActivity ?: return@Function true
      WidgetExpiryReceiver.hasInstalledWidget(context, name)
    }
  }
}
