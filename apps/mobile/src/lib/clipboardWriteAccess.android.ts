import { requireNativeModule } from "expo";

/** Android drops a blocked write without an error, and expo-clipboard reports it as copied. */
export function canWriteClipboard(): boolean {
  const { canWriteClipboard: canWrite } = requireNativeModule<{
    // Missing from app builds older than this JavaScript.
    canWriteClipboard?: () => boolean;
  }>("SupatermComposerEditor");
  return canWrite?.() ?? true;
}
