import { cueLength, play, unlock, type Handle } from "@anaarsonist/ruido";
import * as themes from "@anaarsonist/ruido/themes";
import { resolveThreadAlertKinds } from "@supaterm/client-runtime/state/thread-alert-kinds";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ClientSettings, NotificationSound } from "@supaterm/contracts/settings";
import { msg, type Msg } from "gt-react";

import { classicNotificationTheme } from "./classicNotificationTheme";
import type { ThreadNotificationKind } from "./components/ThreadNotificationCoordinator.logic";
import { isElectron } from "./env";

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

export function threadNotificationMode(kind: ThreadNotificationKind, settings: ClientSettings) {
  const { notifyOnCompletion } = resolveThreadAlertKinds(settings.notificationsOnlyWhenNeeded);
  return kind === "completion" && !notifyOnCompletion ? "off" : settings.notificationMode;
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
  // Chromium's audio process starts with the first AudioContext and stays until the app quits, so
  // desktop, which needs no gesture, waits for the first alert.
  if (primed || isElectron) return;
  void unlock().then((ready) => {
    if (ready) primed = true;
  });
}

async function notificationOptions(sound: NotificationSound) {
  const theme = sound === "classic" ? await classicNotificationTheme() : themes[sound];
  return { theme, emphasis: "strong" } as const;
}

export function previewNotificationSound(sound: NotificationSound, onlyWhenNeeded: boolean) {
  let cancelled = false;
  const handles: Handle[] = [];
  void notificationOptions(sound).then((options) => {
    if (cancelled) return;
    const { success, notify } = options.theme.cues;
    const { notifyOnCompletion } = resolveThreadAlertKinds(onlyWhenNeeded);
    if (notifyOnCompletion) handles.push(play(success!, options));
    const delay = notifyOnCompletion ? cueLength(success!) + 0.1 : 0;
    handles.push(play(notify!, { ...options, delay }));
  });
  return () => {
    cancelled = true;
    for (const handle of handles) handle.stop();
  };
}

export async function playNotificationSound(
  kind: ThreadNotificationKind,
  readSettings: () => ClientSettings,
  source: "thread" | "guide" = "thread",
) {
  if (!primed && !isElectron) return;
  const sound = readSettings().notificationSound;
  const shouldPlay = () => {
    const settings = readSettings();
    const mode =
      source === "thread" ? threadNotificationMode(kind, settings) : settings.notificationMode;
    return (
      hasNotificationSound(mode) && sound === settings.notificationSound && !playing[kind]?.playing
    );
  };
  if (!shouldPlay()) return;
  const options = await notificationOptions(sound);
  if (!shouldPlay() || !(await unlock()) || !shouldPlay()) return;
  playing[kind] = play(kind === "completion" ? "success" : "notify", options);
}
