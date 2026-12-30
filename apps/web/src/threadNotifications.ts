import { cueLength, play, unlock, type Handle } from "@anaarsonist/ruido";
import * as themes from "@anaarsonist/ruido/themes";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ClientSettings, NotificationSound } from "@supaterm/contracts/settings";
import { msg, type Msg } from "gt-react";

import type { ThreadNotificationKind } from "./components/ThreadNotificationCoordinator.logic";

type NotificationMode = ClientSettings["notificationMode"];
export const NOTIFICATION_MODE_LABELS = {
  off: msg({ context: "notification setting, no notifications or sound" })`Off`,
  notifications: msg("Notifications only"),
  sound: msg("Sound only"),
  "notifications-and-sound": msg("Notifications with sound"),
} satisfies Record<NotificationMode, string | Msg>;

export function hasNotificationSound(mode: NotificationMode) {
  return mode === "sound" || mode === "notifications-and-sound";
}

export function hasDesktopNotifications(mode: NotificationMode) {
  return mode === "notifications" || mode === "notifications-and-sound";
}

const TAG_HASH_OFFSET_BASIS = 0xcbf29ce484222325n;
const TAG_HASH_PRIME = 0x100000001b3n;
const TAG_HASH_MASK = 0xffffffffffffffffn;

export function threadNotificationTag(environmentId: EnvironmentId, threadId: ThreadId): string {
  const key = `${environmentId}:${threadId}`;
  let hash = TAG_HASH_OFFSET_BASIS;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= BigInt(key.charCodeAt(index));
    hash = (hash * TAG_HASH_PRIME) & TAG_HASH_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

let originalFavicon: HTMLLinkElement | undefined;
let badgeFavicon: HTMLLinkElement | undefined;

export function setNotificationBadge(count: number) {
  const bridge = window.desktopBridge;
  let image: string | null = null;
  if (count > 0 && (!bridge || bridge.getClientPlatform() === "win32")) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#e5484d";
      context.beginPath();
      context.arc(32, 32, 28, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = "white";
      context.font = `600 ${count > 9 ? 30 : 40}px "Segoe UI", sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(count > 9 ? "9+" : String(count), 32, 34);
      image = canvas.toDataURL("image/png");
    }
  }
  if (!bridge) {
    if (image) {
      if (!badgeFavicon) {
        originalFavicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? undefined;
        badgeFavicon = document.createElement("link");
        badgeFavicon.rel = "icon";
        badgeFavicon.type = "image/png";
        badgeFavicon.sizes.value = "64x64";
        originalFavicon?.remove();
        document.head.append(badgeFavicon);
      }
      badgeFavicon.href = image;
    } else if (badgeFavicon) {
      badgeFavicon.remove();
      badgeFavicon = undefined;
      if (originalFavicon) document.head.append(originalFavicon);
      originalFavicon = undefined;
    }
  }
  void bridge?.setNotificationBadge({ count, image }).catch(() => undefined);
}

const playing: Partial<Record<ThreadNotificationKind, Handle>> = {};
let primed = false;

export function unlockNotificationAudio() {
  if (primed) return;
  void unlock().then((ready) => {
    if (ready) primed = true;
  });
}

function notificationOptions(sound: NotificationSound) {
  return { theme: themes[sound], emphasis: "strong" } as const;
}

export function previewNotificationSound(sound: NotificationSound, onlyWhenNeeded: boolean) {
  const options = notificationOptions(sound);
  const { success, notify } = options.theme.cues;
  const completion = onlyWhenNeeded ? undefined : play(success!, options);
  const delay = completion ? cueLength(success!) + 0.1 : 0;
  const input = play(notify!, { ...options, delay });
  return () => {
    completion?.stop();
    input.stop();
  };
}

export async function playNotificationSound(
  kind: ThreadNotificationKind,
  readSettings: () => ClientSettings,
) {
  if (!primed || !(await unlock())) return;
  const { notificationMode, notificationSound } = readSettings();
  if (!hasNotificationSound(notificationMode) || playing[kind]?.playing) return;
  playing[kind] = play(
    kind === "completion" ? "success" : "notify",
    notificationOptions(notificationSound),
  );
}
