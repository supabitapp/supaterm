package expo.modules.supatermcomposereditor

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import android.app.AppOpsManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.Process
import org.json.JSONObject
import org.json.JSONArray

internal object SupatermComposerClipboard {
  // Clipboard bridges can echo our text back without its HTML context metadata.
  private var copiedContext: Pair<String, String>? = null

  private val htmlOpenTagRegex = Regex("<html(?=[\\s>])", RegexOption.IGNORE_CASE)
  private val htmlFragmentAttrRegex =
    Regex(
      """^(?:\s*<!DOCTYPE[^>]*>)?\s*<(?:html|div|pre)\b[^>]*""" +
        """\bdata-supaterm-context-fragment=(?:"[^"]+"|'[^']+')""",
      RegexOption.IGNORE_CASE
    )

  private fun hasContextFragmentAttribute(html: String): Boolean =
    htmlFragmentAttrRegex.containsMatchIn(html)

  private fun filterFragment(text: String, fragment: String): Pair<String, String>? {
    val payload = try {
      JSONObject(fragment)
    } catch (_: Exception) {
      null
    }
    val records = payload?.optJSONArray("records")
    if (payload == null || records == null) return null
    val all = (0 until records.length()).map { records.getJSONObject(it) }
    val selected = all.filter { text.contains("/${it.optString("contextId")})") }.toMutableList()
    val screenshots = selected.map { it.optString("screenshotContextId") }.toSet()
    selected.addAll(
      all.filter {
        screenshots.contains(it.optString("contextId")) &&
          !selected.contains(it)
      }
    )
    return if (selected.isEmpty()) {
      null
    } else {
      payload.put("records", JSONArray(selected))
      val serialized = payload.toString()
      val encoded = java.net.URLEncoder.encode(serialized, "UTF-8").replace("+", "%20")
      serialized to encoded
    }
  }

  private fun htmlWithFragment(existingHtml: String?, text: String, encoded: String): String =
    when {
      existingHtml.isNullOrEmpty() -> {
        val escaped = text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        "<pre data-supaterm-context-fragment=\"$encoded\">$escaped</pre>"
      }
      hasContextFragmentAttribute(existingHtml) -> existingHtml
      else -> {
        val match = htmlOpenTagRegex.find(existingHtml)
        if (match != null) {
          existingHtml.replaceRange(
            match.range,
            "${match.value} data-supaterm-context-fragment=\"$encoded\""
          )
        } else {
          "<div data-supaterm-context-fragment=\"$encoded\">$existingHtml</div>"
        }
      }
    }

  /** Whether Android accepts clipboard writes from this app. A blocked write is dropped without an error. */
  @Suppress("DEPRECATION")
  fun canWrite(context: Context): Boolean {
    val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager ?: return true
    val uid = Process.myUid()
    val mode = runCatching {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        appOps.checkOpNoThrow("android:write_clipboard", uid, context.packageName)
      } else {
        // Android 8 enforces this op but has no name for it, only the hidden number 30.
        AppOpsManager::class
          .java
          .getMethod("checkOpNoThrow", Int::class.java, Int::class.java, String::class.java)
          .invoke(appOps, 30, uid, context.packageName) as Int
      }
    }
      .getOrDefault(AppOpsManager.MODE_ALLOWED)
    return mode == AppOpsManager.MODE_ALLOWED
  }

  @Synchronized
  fun write(context: Context, text: String, fragment: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val filtered = filterFragment(text, fragment)
    if (filtered == null) {
      copiedContext = null
      clipboard.setPrimaryClip(ClipData.newPlainText("supaterm", text))
      return
    }
    val (serialized, encoded) = filtered
    copiedContext = text to serialized
    clipboard.setPrimaryClip(
      ClipData.newHtmlText("supaterm", text, htmlWithFragment(null, text, encoded))
    )
  }

  @Synchronized
  fun attach(context: Context, text: String, fragment: String, expectedText: String? = null) {
    val filtered = filterFragment(text, fragment) ?: return
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val clip = clipboard.primaryClip
    val item = if (clip != null && clip.itemCount > 0) clip.getItemAt(0) else null
    if (item?.text?.toString() != (expectedText ?: text)) return
    val (serialized, encoded) = filtered
    copiedContext = text to serialized
    clipboard.setPrimaryClip(
      ClipData.newHtmlText("supaterm", text, htmlWithFragment(item.htmlText, text, encoded))
    )
  }

  @Synchronized
  fun read(context: Context): Map<String, String> {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val clip = clipboard.primaryClip
    val item = if (clip != null && clip.itemCount > 0) clip.getItemAt(0) else null
    val text = item?.text?.toString() ?: ""
    val html = item?.htmlText ?: ""
    val copied = copiedContext?.takeIf {
      clip?.itemCount == 1 && item?.uri == null && it.first == text
    }
    if (copied == null) copiedContext = null
    return mapOf(
      "text" to text,
      "html" to html,
      "fragment" to
        if (!hasContextFragmentAttribute(html)) copied?.second.orEmpty() else ""
    )
  }
}

class SupatermComposerEditorModule : Module() {
  @Suppress("LongMethod") // A flat list of the view's props and events.
  override fun definition() = ModuleDefinition {
    Name("SupatermComposerEditor")

    AsyncFunction("writeContextClipboard") { text: String, fragment: String ->
      val context = requireNotNull(appContext.reactContext)
      SupatermComposerClipboard.write(context, text, fragment)
      check(SupatermComposerClipboard.canWrite(context)) { "Android blocked the clipboard write" }
    }

    Function("canWriteClipboard") {
      SupatermComposerClipboard.canWrite(requireNotNull(appContext.reactContext))
    }

    AsyncFunction("attachContextClipboard") {
        text: String,
        fragment: String,
        expectedText: String?
      ->
      SupatermComposerClipboard.attach(
        requireNotNull(appContext.reactContext),
        text,
        fragment,
        expectedText
      )
    }

    View(SupatermComposerEditorView::class) {
      Prop("controlledDocumentJson") { view: SupatermComposerEditorView, documentJson: String ->
        view.setControlledDocumentJson(documentJson)
      }
      Prop("themeJson") { view: SupatermComposerEditorView, themeJson: String ->
        view.setThemeJson(themeJson)
      }
      Prop("clipboardFragment") { view: SupatermComposerEditorView, fragment: String ->
        view.setClipboardFragment(fragment)
      }
      Prop("placeholder") { view: SupatermComposerEditorView, placeholder: String ->
        view.setPlaceholder(placeholder)
      }
      Prop("placeholderHint") { view: SupatermComposerEditorView, placeholderHint: String ->
        view.setPlaceholderHint(placeholderHint)
      }
      Prop("fontFamily") { view: SupatermComposerEditorView, fontFamily: String ->
        view.setFontFamily(fontFamily)
      }
      Prop("fontSize") { view: SupatermComposerEditorView, fontSize: Double ->
        view.setFontSize(fontSize.toFloat())
      }
      Prop("lineHeight") { view: SupatermComposerEditorView, lineHeight: Double ->
        view.setLineHeight(lineHeight.toFloat())
      }
      Prop("contentInsetVertical") { view: SupatermComposerEditorView, inset: Double ->
        view.setContentInsetVertical(inset.toInt())
      }

      Prop("singleLineCentered") { view: SupatermComposerEditorView, singleLineCentered: Boolean ->
        view.setSingleLineCentered(singleLineCentered)
      }
      Prop("editable") { view: SupatermComposerEditorView, editable: Boolean ->
        view.setEditable(editable)
      }
      Prop("readOnly") { view: SupatermComposerEditorView, readOnly: Boolean ->
        view.setReadOnly(readOnly)
      }
      Prop("enterBehavior") { view: SupatermComposerEditorView, behavior: String ->
        view.setEnterBehavior(behavior)
      }
      Prop("submitEnabled") { view: SupatermComposerEditorView, enabled: Boolean ->
        view.setSubmitEnabled(enabled)
      }
      Prop("scrollEnabled") { view: SupatermComposerEditorView, scrollEnabled: Boolean ->
        view.setScrollEnabled(scrollEnabled)
      }
      Prop("autoFocus") { view: SupatermComposerEditorView, autoFocus: Boolean ->
        view.setAutoFocus(autoFocus)
      }
      Prop("autoCorrect") { view: SupatermComposerEditorView, autoCorrect: Boolean ->
        view.setAutoCorrect(autoCorrect)
      }
      Prop("spellCheck") { view: SupatermComposerEditorView, spellCheck: Boolean ->
        view.setSpellCheck(spellCheck)
      }
      Prop("textPasteThresholdBytes") { view: SupatermComposerEditorView, threshold: Int ->
        view.setTextPasteThresholdBytes(threshold)
      }
      Prop("maxInputChars") { view: SupatermComposerEditorView, maxInputChars: Int ->
        view.setMaxInputChars(maxInputChars)
      }

      Events(
        "onComposerChange",
        "onComposerSelectionChange",
        "onComposerFocus",
        "onComposerBlur",
        "onComposerSubmit",
        "onComposerPasteImages",
        "onComposerContextPress",
        "onComposerPasteContext",
        "onComposerPasteText",
        "onComposerContentSizeChange",
      )

      AsyncFunction("focus") { view: SupatermComposerEditorView ->
        view.focusEditor()
      }
      AsyncFunction("blur") { view: SupatermComposerEditorView ->
        view.blurEditor()
      }
      AsyncFunction("readState") { view: SupatermComposerEditorView ->
        view.readState()
      }
      AsyncFunction("setSelection") { view: SupatermComposerEditorView, start: Int, end: Int ->
        view.setSelection(start, end)
      }
    }
  }
}
