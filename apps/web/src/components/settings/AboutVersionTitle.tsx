import { CheckIcon, CopyIcon } from "@supaterm/icons";
import { APP_VERSION } from "../../branding";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { Button } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { msg, T, useGT, useMessages } from "gt-react";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";

export function AboutVersionTitle() {
  const gt = useGT();
  const messages = useMessages();
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    target: {
      target: "version",
      unavailableMessage: msg("Clipboard API is unavailable while copying version."),
      failureMessage: msg("Failed to copy version to the clipboard."),
    },
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not copy version`,
          description: thrownErrorMessage(error, messages),
        }),
      );
    },
  });

  return (
    <span className="flex flex-wrap items-center gap-x-1">
      <T>Version</T>
      <SharedTooltipTrigger
        render={
          <Button
            size="sm-multiline"
            className="max-w-full"
            variant="ghost-muted"
            aria-label={gt`Copy version ${{ version: APP_VERSION }}`}
            onClick={() => copyToClipboard(APP_VERSION, undefined)}
          >
            <code className="text-xs wrap-anywhere">{APP_VERSION}</code>
            {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
          </Button>
        }
        label={isCopied ? gt`Copied` : <T>Copy version</T>}
      />
    </span>
  );
}
