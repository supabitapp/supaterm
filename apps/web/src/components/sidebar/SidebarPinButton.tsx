import { PinIcon, PinFilledIcon } from "@supaterm/icons";
import { useGT } from "gt-react";

import { useInlineConfirm } from "~/hooks/useInlineConfirm";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";

import { InlineConfirmIcon, InlineConfirmTooltip } from "../InlineConfirm";
import {
  SIDEBAR_ROW_ACTION_CLASS_NAME,
  SIDEBAR_ROW_ACTION_MUTED_CLASS_NAME,
} from "./sidebarRowLayout";

export function SidebarPinButton({
  pinned,
  shortcut,
  onPin,
  onUnpin,
}: {
  pinned: boolean;
  shortcut: string | null;
  onPin: () => void;
  onUnpin: () => void;
}) {
  const gt = useGT();
  const confirmThreadUnpin = useClientSettings((settings) => settings.confirmThreadUnpin);
  const confirm = useInlineConfirm<"unpin">();
  const armed = pinned && confirm.armed === "unpin";
  const target =
    pinned && confirmThreadUnpin
      ? confirm.bind("unpin", onUnpin)
      : { onClick: pinned ? onUnpin : onPin };
  const label = pinned ? gt`Unpin thread` : gt`Pin thread`;
  return (
    <InlineConfirmTooltip
      armed={armed}
      required={pinned && confirmThreadUnpin}
      tip={label}
      armedTip={gt`Click again to unpin`}
      shortcut={shortcut}
      render={
        <button
          type="button"
          aria-label={armed ? gt`Confirm unpin` : label}
          {...target}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            target.onClick(event);
          }}
          onPointerDown={(event) => event.stopPropagation()}
          className={cn(
            SIDEBAR_ROW_ACTION_CLASS_NAME,
            SIDEBAR_ROW_ACTION_MUTED_CLASS_NAME,
            "[&_svg]:size-3.5",
          )}
        />
      }
    >
      <InlineConfirmIcon armed={armed}>
        {pinned ? <PinFilledIcon aria-hidden /> : <PinIcon aria-hidden />}
      </InlineConfirmIcon>
    </InlineConfirmTooltip>
  );
}
