import { APP_DISPLAY_NAME } from "~/branding";
import { useBroadcastMode } from "~/hooks/useBroadcastMode";
import type { ScopedThreadRef } from "@supaterm/contracts";
import { T } from "gt-react";
import { useEffect } from "react";

import { useClientSettings } from "../hooks/useSettings";
import {
  closeAllThreadPopouts,
  closeThreadPopout,
  revealThreadPopout,
  useThreadPopoutStore,
} from "../threadPopoutStore";
import { Button } from "./ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "./ui/empty";

/** Draws each popped-out thread into its window. */
export function ThreadPopoutHost() {
  const enabled = useClientSettings((settings) => settings.threadPopoutWindowsEnabled);
  const popouts = useThreadPopoutStore((state) => state.popouts);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- closes the native windows while the Labs setting is off, including one that finished opening after it turned off
  useEffect(() => {
    if (!enabled && popouts.length > 0) closeAllThreadPopouts();
  }, [enabled, popouts]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- closes the native windows when a route without the app shell, such as /connect, unmounts this host
  useEffect(() => closeAllThreadPopouts, []);
  return popouts.map((popout) => <popout.ThreadPopoutWindow key={popout.key} popout={popout} />);
}

/** What the main window shows for a thread that is open in its own window. */
export function PoppedOutThreadState({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>
          <T>This thread is in its own window</T>
        </EmptyTitle>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center">
        <Button size="sm" onClick={() => closeThreadPopout(threadRef)}>
          <T>Bring back here</T>
        </Button>
        <Button size="sm" variant="outline" onClick={() => revealThreadPopout(threadRef)}>
          <T>Show window</T>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
