import type { ThreadReferenceCopyTarget } from "@supaterm/client-runtime/thread-reference";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextFragment,
} from "@supaterm/shared/composerContextClipboard";

import { stackedThreadToast, toastManager } from "../components/ui/toast";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { m } from "../i18n/messages";
import { msg } from "gt-react";

export async function copyThreadReference(target: ThreadReferenceCopyTarget): Promise<void> {
  const fragment = target.fragment ? encodeComposerContextFragment(target.fragment) : null;
  try {
    await writeTextToClipboard(
      target.value,
      target.kind === "pull-request"
        ? {
            target: target.clipboardTarget,
            unavailableMessage: msg(
              "Clipboard API is unavailable while copying pull request link.",
            ),
            failureMessage: msg("Failed to copy pull request link to the clipboard."),
          }
        : {
            target: target.clipboardTarget,
            unavailableMessage: msg("Clipboard API is unavailable while copying thread."),
            failureMessage: msg("Failed to copy thread to the clipboard."),
          },
      fragment ? { [COMPOSER_CONTEXT_CLIPBOARD_MIME]: fragment } : undefined,
    );
  } catch (error) {
    console.error(error);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: target.failureTitle,
        description: error instanceof Error ? error.message : m(msg("An error occurred.")),
      }),
    );
  }
}
