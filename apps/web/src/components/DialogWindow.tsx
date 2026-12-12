import { Fragment, type ReactNode, useEffect, useEffectEvent, useState } from "react";

import { OwnerWindowContext } from "../lib/ownerWindow";
import { useThreadPopoutStore, useWorkingThreadPopout } from "../threadPopoutStore";
import { PortalContainerContext } from "./ui/portal-container";

export function DialogWindow(props: {
  readonly open?: boolean;
  readonly onWindowClosed: () => void;
  readonly children: ReactNode;
}) {
  const { open = true } = props;
  const working = useWorkingThreadPopout();
  const [pin, setPin] = useState({ open, popout: working, windowsClosed: 0 });
  const windowClosed = useThreadPopoutStore(
    (state) => pin.popout !== undefined && !state.popouts.includes(pin.popout),
  );
  if (windowClosed) {
    setPin({ open, popout: open ? working : undefined, windowsClosed: pin.windowsClosed + 1 });
  } else if (open !== pin.open) {
    setPin({ ...pin, open, popout: open ? working : pin.popout });
  }
  const { popout } = pin;

  const cancel = useEffectEvent(props.onWindowClosed);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- subscribes to the pop-out store to cancel the dialog when the native window it is drawn in closes
  useEffect(() => {
    if (!open || popout === undefined) return;
    const cancelIfClosed = () => {
      if (!useThreadPopoutStore.getState().popouts.includes(popout)) cancel();
    };
    cancelIfClosed();
    return useThreadPopoutStore.subscribe(cancelIfClosed);
  }, [open, popout]);

  return (
    <OwnerWindowContext value={popout?.window ?? null}>
      <PortalContainerContext value={popout?.popups}>
        <Fragment key={pin.windowsClosed}>{props.children}</Fragment>
      </PortalContainerContext>
    </OwnerWindowContext>
  );
}
