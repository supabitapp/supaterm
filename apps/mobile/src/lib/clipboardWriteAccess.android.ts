import { requireNativeModule } from "expo";

export function canWriteClipboard(): boolean {
  const { canWriteClipboard: canWrite } = requireNativeModule<{
    canWriteClipboard?: () => boolean;
  }>("SupatermComposerEditor");
  return canWrite?.() ?? true;
}
