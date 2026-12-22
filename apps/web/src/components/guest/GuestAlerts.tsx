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

/**
 * Says the agent waits on this page: a count in the tab's title, and a notification while the
 * page is out of view for someone who turned those on.
 */
export function GuestAlerts({
  title,
  waiting,
}: {
  /** The tab's title without the count. */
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

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- writes the browser tab's title
  useEffect(() => {
    document.title = waiting.length === 0 ? title : `(${waiting.length}) ${title}`;
  }, [title, waiting.length]);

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
