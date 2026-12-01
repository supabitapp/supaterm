import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useRef } from "react";

import { getClientSettings } from "~/hooks/useSettings";
import { readLocalApi } from "~/localApi";
import { useEnvironment, usePrimaryEnvironmentId } from "~/state/environments";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "~/threadNotifications";

import { useTailnetView } from "./settings/useTailnetView";
import { stepTailnetAttention, type TailnetAttention } from "./TailnetAttentionCoordinator.logic";
import { toastManager } from "./ui/toast";

const SECTION_ID = "built-in-tailscale";

/** Tells the user when this machine's built-in Tailscale needs them, unless its settings are on screen. */
export function TailnetAttentionCoordinator() {
  const gt = useGT();
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const label = useEnvironment(environmentId)?.label;
  const view = useTailnetView(environmentId)?.view ?? null;
  const alerted = useRef<TailnetAttention | null>(null);

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- raises toasts and system notifications, which live outside React
  useEffect(() => {
    if (view === null) return;
    const step = stepTailnetAttention(alerted.current, view.kind);
    alerted.current = step.alerted;
    if (step.alert === null) return;
    const looking = document.visibilityState === "visible" && document.hasFocus();
    if (looking && document.getElementById(SECTION_ID) !== null) return;

    const machine = label ?? view.hostname;
    const openSettings = () =>
      void navigate({ to: "/settings/access", hash: SECTION_ID, hashScrollIntoView: false });
    const link = view.account?.link ?? null;
    const alert =
      step.alert === "sign-in"
        ? {
            title: gt("Built-in Tailscale needs you to sign in"),
            body: gt("{machine} is off your tailnet until you sign in.", { machine }),
            actionLabel: gt("Open settings"),
            act: openSettings,
          }
        : step.alert === "approval"
          ? {
              title: gt("Approve {machine} in Tailscale", { machine }),
              body: gt("Other devices can reach it once a tailnet admin approves it."),
              actionLabel: link?.label ?? gt("Open settings"),
              act: link ? () => void readLocalApi()?.shell.openExternal(link.url) : openSettings,
            }
          : {
              title: gt("Built-in Tailscale stopped"),
              body: view.account?.detail ?? "",
              actionLabel: gt("Open settings"),
              act: openSettings,
            };

    const mode = getClientSettings().notificationMode;
    if (hasNotificationSound(mode)) {
      void playNotificationSound("input", () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    }
    if (
      !looking &&
      hasDesktopNotifications(mode) &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      try {
        const notification = new Notification(alert.title, {
          body: alert.body,
          tag: `tailnet:${environmentId}`,
          silent: true,
        });
        notification.addEventListener("click", () => {
          notification.close();
          window.focus();
          alert.act();
        });
        return;
      } catch {
        // Some browsers expose Notification but reject desktop presentation.
      }
    }
    const toastId = toastManager.add({
      type: step.alert === "stopped" ? "error" : "warning",
      title: alert.title,
      description: alert.body,
      data: { hideCopyButton: true },
      actionProps: {
        children: alert.actionLabel,
        onClick: () => {
          toastManager.close(toastId);
          alert.act();
        },
      },
    });
  }, [environmentId, gt, label, navigate, view]);

  return null;
}
