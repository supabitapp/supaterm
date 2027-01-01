import { CheckIcon, CopyIcon } from "@supaterm/icons";
import { APP_VERSION, RELEASE_CHANNEL } from "../../branding";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { getDesktopUpdateReleaseUrl } from "../desktopUpdate.logic";
import { Button, InlineButton } from "../ui/button";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { msg, T, useGT, useMessages } from "gt-react";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";

// Preview releases stay drafts that 404 for users.
const RELEASE_URL =
  RELEASE_CHANNEL === "dev" || RELEASE_CHANNEL === "preview" || APP_VERSION === "0.0.0"
    ? null
    : getDesktopUpdateReleaseUrl(APP_VERSION);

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

  const version = <code className="text-xs wrap-anywhere">{APP_VERSION}</code>;
  const copyIcon = isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />;
  const copyProps = {
    variant: "ghost-muted" as const,
    "aria-label": gt`Copy version ${{ version: APP_VERSION }}`,
    onClick: () => copyToClipboard(APP_VERSION, undefined),
  };
  const copyLabel = isCopied ? gt`Copied` : <T>Copy version</T>;

  return (
    <span className="flex flex-wrap items-center gap-x-1">
      <T>Version</T>
      {RELEASE_URL === null ? (
        <SharedTooltipTrigger
          render={
            <Button size="sm-multiline" className="max-w-full" {...copyProps}>
              {version}
              {copyIcon}
            </Button>
          }
          label={copyLabel}
        />
      ) : (
        <>
          <SharedTooltipTrigger
            render={
              <InlineButton
                tone="muted"
                aria-label={`${APP_VERSION}, ${gt`View release on GitHub`}`}
                render={<a href={RELEASE_URL} target="_blank" rel="noreferrer noopener" />}
              >
                {version}
              </InlineButton>
            }
            label={gt`View release on GitHub`}
          />
          <SharedTooltipTrigger
            render={
              <Button size="icon-sm" {...copyProps}>
                {copyIcon}
              </Button>
            }
            label={copyLabel}
          />
        </>
      )}
    </span>
  );
}
