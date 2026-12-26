import { play, unlock, type Handle } from "@anaarsonist/ruido";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ClientSettings } from "@supaterm/contracts/settings";
import { msg, type Msg } from "gt-react";

import completionUrl from "./assets/notification-completion.mp3";
import inputUrl from "./assets/notification-input.mp3";
import { getClientSettings } from "./hooks/useSettings";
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

const classicUrls = { completion: completionUrl, input: inputUrl };
const buffers = new Map<ThreadNotificationKind, Promise<AudioBuffer>>();
const playingUntil = new Map<ThreadNotificationKind, number>();
let classicContext: AudioContext | undefined;

function loadClassicSound(context: AudioContext, kind: ThreadNotificationKind) {
  let buffer = buffers.get(kind);
  if (!buffer) {
    buffer = fetch(classicUrls[kind])
      .then((response) => response.arrayBuffer())
      .then((data) => context.decodeAudioData(data))
      .catch((error: unknown) => {
        buffers.delete(kind);
        throw error;
      });
    buffers.set(kind, buffer);
  }
  return buffer;
}

export function unlockNotificationAudio() {
  prepareNotificationAudio(getClientSettings().notificationSound);
}

export function prepareNotificationAudio(sound: ClientSettings["notificationSound"]) {
  if (sound === "classic") {
    if (typeof AudioContext === "undefined" || classicContext?.state === "running") return;
    classicContext ??= new AudioContext();
    void classicContext.resume().catch(() => undefined);
    for (const kind of ["completion", "input"] as const) {
      void loadClassicSound(classicContext, kind).catch(() => undefined);
    }
    return;
  }
  if (primed) return;
  void unlock().then((ready) => {
    if (ready) primed = true;
  });
}

export async function playNotificationSound(
  kind: ThreadNotificationKind,
  shouldPlay: () => boolean,
) {
  if (getClientSettings().notificationSound === "classic") {
    const context = classicContext;
    if (!context || context.state !== "running") return;
    const buffer = await loadClassicSound(context, kind).catch(() => null);
    if (!buffer || !shouldPlay() || getClientSettings().notificationSound !== "classic") return;
    if (context.currentTime < (playingUntil.get(kind) ?? 0)) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start();
    playingUntil.set(kind, context.currentTime + buffer.duration);
    return;
  }
  if (!primed || !(await unlock())) return;
  if (!shouldPlay() || playing[kind]?.playing) return;
  playing[kind] = play(kind === "completion" ? "success" : "notify", { emphasis: "strong" });
}
