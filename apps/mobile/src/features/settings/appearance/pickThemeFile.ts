import { MAX_THEME_FILE_BYTES } from "@supaterm/client-runtime/theme-editor";
import { getMessages, msg } from "gt-react-native";

import { beginForegroundHandoff } from "../../../lib/foreground-handoff";
import { removePickerCacheFiles } from "../../../lib/composerImages";

export async function pickThemeFile(): Promise<{
  readonly name: string;
  readonly text: string;
} | null> {
  const m = await getMessages();
  const { getDocumentAsync } = await import("expo-document-picker");
  const endHandoff = beginForegroundHandoff();
  let result: Awaited<ReturnType<typeof getDocumentAsync>>;
  try {
    result = await getDocumentAsync({ multiple: false, copyToCacheDirectory: true });
  } finally {
    endHandoff();
  }
  const file = result.canceled ? undefined : result.assets[0];
  if (file === undefined) return null;
  try {
    const { File } = await import("expo-file-system");
    const copy = new File(file.uri);
    if (copy.size > MAX_THEME_FILE_BYTES) {
      throw new Error(m(msg("This file is too large to be a theme.")));
    }
    return { name: file.name, text: await copy.text() };
  } finally {
    await removePickerCacheFiles([file.uri]);
  }
}
