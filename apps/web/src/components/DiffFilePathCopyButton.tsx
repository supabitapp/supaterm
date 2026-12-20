import { formatFilePathForClipboard } from "@supaterm/client-runtime/media-actions";
import { CheckIcon, CopyIcon } from "@supaterm/icons";

import { useRef } from "react";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { cn } from "../lib/utils";
import { ANCHORED_COPY_TOAST_TIMEOUT_MS, showAnchoredCopyErrorToast } from "./ui/anchoredCopyToast";
import { Button } from "./ui/button";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { useGT, useMessages } from "gt-react";

export function DiffFilePathCopyButton({
  filePath,
  workspaceRoot,
}: {
  filePath: string;
  workspaceRoot: string | undefined;
}) {
  const m = useMessages();
  const gt = useGT();
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onError: (error) => showAnchoredCopyErrorToast(ref, error, m),
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
  });

  const Icon = isCopied ? CheckIcon : CopyIcon;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          ref={ref}
          size="icon-micro"
          variant="ghost-muted"
          aria-label={isCopied ? gt`Copied` : gt`Copy file path`}
          onClick={() =>
            copyToClipboard(formatFilePathForClipboard(filePath, workspaceRoot), undefined)
          }
        />
      }
      label={
        <>
          <p>{isCopied ? gt`Copied` : gt`Copy path`}</p>
        </>
      }
    >
      <Icon className={cn("size-3", isCopied && "text-success")} />
    </SharedTooltipTrigger>
  );
}
