import { BellIcon, BellRingIcon } from "@supaterm/icons";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const ALERTS_KEY = "supaterm:guest-alerts";
// Phones either lack page notifications or throw on creating one.
const canNotify = () =>
  typeof Notification !== "undefined" && window.matchMedia("(pointer: fine)").matches;
const alertsOn = () =>
  canNotify() && Notification.permission === "granted" && localStorage.getItem(ALERTS_KEY) === "on";

/** Names the tab after the thread, with a count of the requests this page can answer. */
export function useGuestTabTitle(title: string, waiting: number) {
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- writes the browser tab's title
  useEffect(() => {
    const before = document.title;
    document.title = waiting === 0 ? title : `(${waiting}) ${title}`;
    return () => {
      document.title = before;
    };
  }, [title, waiting]);
}

/** Notifies someone who turned that on when the agent waits while the page is out of view. */
export function GuestAlerts({
  title,
  waiting,
}: {
  readonly title: string;
  /** The requests this page can answer. */
  readonly waiting: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const [on, setOn] = useState(alertsOn);
  const [blocked, setBlocked] = useState(false);
  const announced = useRef<ReadonlySet<string>>(new Set());
  const key = waiting.join("\n");
  const body = gt`The agent is waiting for your answer.`;

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- raises a system notification for a request that just arrived
  useEffect(() => {
    const ids = key === "" ? [] : key.split("\n");
    const arrived = ids.some((id) => !announced.current.has(id));
    announced.current = new Set(ids);
    if (!on || !arrived || document.hasFocus()) return;
    const notification = new Notification(title, { body, tag: "supaterm-guest-waiting" });
    notification.addEventListener("click", () => {
      window.focus();
      notification.close();
    });
  }, [key, on, title, body]);

  if (!canNotify()) return null;
  const label = blocked
    ? gt`Notifications are blocked in your browser settings`
    : on
      ? gt`Stop notifying me`
      : gt`Notify me when the agent needs me`;
  return (
    <SharedTooltipTrigger
      side="bottom"
      label={label}
      render={
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={label}
          aria-pressed={on}
          onClick={async () => {
            const next = !on && (await Notification.requestPermission()) === "granted";
            localStorage.setItem(ALERTS_KEY, next ? "on" : "off");
            setBlocked(Notification.permission === "denied");
            setOn(next);
          }}
        />
      }
    >
      {on ? <BellRingIcon /> : <BellIcon />}
    </SharedTooltipTrigger>
  );
}
