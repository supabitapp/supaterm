# libsupaterm_iroh.so binds these natives and calls IrohListener.onEvent by name.
-keep class expo.modules.supatermiroh.IrohNative { *; }
-keep interface expo.modules.supatermiroh.IrohListener { *; }
