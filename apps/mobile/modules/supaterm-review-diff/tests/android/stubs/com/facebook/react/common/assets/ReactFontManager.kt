package com.facebook.react.common.assets

import android.content.res.AssetManager
import android.graphics.Typeface
import android.graphics.fonts.Font
import android.graphics.fonts.FontFamily
import java.io.File

private const val JETBRAINS_MONO = "node_modules/@expo-google-fonts/jetbrains-mono"

// Keep in sync with the Android code fonts in app.config.ts.
object ReactFontManager {
  private val customTypefaces = mapOf(
    "JetBrainsMono" to bundledTypeface(
      400 to "$JETBRAINS_MONO/400Regular/JetBrainsMono_400Regular.ttf",
      500 to "$JETBRAINS_MONO/500Medium/JetBrainsMono_500Medium.ttf",
      700 to "$JETBRAINS_MONO/700Bold/JetBrainsMono_700Bold.ttf",
    ),
    "MesloLGS-NF-Regular" to bundledTypeface(
      400 to "assets/fonts/MesloLGS-NF-Regular.ttf",
      700 to "assets/fonts/MesloLGS-NF-Bold.ttf",
    ),
  )

  fun getInstance() = this

  fun getTypeface(fontFamilyName: String, style: Int, assets: AssetManager?): Typeface =
    getTypeface(fontFamilyName, style, if (style and Typeface.BOLD != 0) 700 else 400, assets)

  fun getTypeface(
    fontFamilyName: String,
    style: Int,
    weight: Int,
    ignored: AssetManager?
  ): Typeface {
    val italic = style and Typeface.ITALIC
    return customTypefaces[fontFamilyName]?.let { Typeface.create(it, weight, italic != 0) }
      ?: Typeface.create(fontFamilyName, if (weight < 700) italic else italic or Typeface.BOLD)
  }

  private fun bundledTypeface(vararg files: Pair<Int, String>): Typeface {
    val mobileRoot = System.getProperty("supaterm.mobileRoot")
    val fonts = files.map { (weight, path) ->
      Font.Builder(File(mobileRoot, path)).setWeight(weight).build()
    }
    val family = FontFamily.Builder(fonts.first())
    fonts.drop(1).forEach(family::addFont)
    return Typeface.CustomFallbackBuilder(family.build()).build()
  }
}
