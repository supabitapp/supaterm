import { useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "@supaterm/icons";
import { memo, useRef } from "react";

import { Button } from "../ui/button";
import { cn } from "~/lib/utils";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import {
  ANCHORED_COPY_TOAST_TIMEOUT_MS,
  showAnchoredCopyErrorToast,
} from "../ui/anchoredCopyToast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export const MessageCopyButton = memo(function MessageCopyButton({
  text,
  label: labelProp,
  icon = CopyIcon,
  extraFlavors,
  size = "xs",
  variant = "outline",
  tooltipSide = "top",
  className,
}: {
  text: string;
  label?: string;
  icon?: typeof CopyIcon;
  extraFlavors?: Readonly<Record<string, string>>;
  size?: "xs" | "icon-xs";
  variant?: "outline" | "ghost";
  tooltipSide?: "top" | "bottom";
  className?: string;
}) {
  const m = useMessages();
  const gt = useGT();
  const idleLabel = labelProp ?? gt`Copy message`;
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onError: (error: Error) => showAnchoredCopyErrorToast(ref, error, m),
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
    ...(extraFlavors ? { extraFlavors } : {}),
  });
  const label = isCopied ? gt`Copied` : idleLabel;

  const Icon = isCopied ? CheckIcon : icon;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          onClick={() => {
            if (!isCopied) copyToClipboard(text);
          }}
          ref={ref}
          type="button"
          size={size}
          variant={variant === "ghost" ? "ghost-muted" : variant}
          className={className}
        />
      }
      label={
        <>
          <p>{label}</p>
        </>
      }
      side={tooltipSide}
    >
      <Icon className={cn("size-3", isCopied && "text-primary")} />
    </SharedTooltipTrigger>
  );
});
