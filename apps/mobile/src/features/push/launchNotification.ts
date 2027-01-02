import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import push from "@supaterm/mobile-push";
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import { logDiagnostic } from "../../lib/diagnosticLog";

interface NotificationResponse {
  readonly actionIdentifier: string;
  readonly notification: {
    readonly request: {
      readonly trigger: { readonly payload?: Record<string, unknown> } | null;
    };
  };
}

interface LaunchNotificationEmitter {
  getLastNotificationResponse?(): NotificationResponse | null;
  addListener(
    event: "onDidReceiveNotificationResponse",
    listener: (response: NotificationResponse) => void,
  ): { remove(): void };
}

const DEFAULT_ACTION_IDENTIFIER = "expo.modules.notifications.actions.DEFAULT";

/**
 * Tells `onThread` the thread of the notification tap that launched the app, before
 * `installPushTaps` opens it. Leaves the response for that to consume. Alerts are encrypted, so only
 * the push module can name their thread. Reads expo-notifications' native module, so that a launch
 * without a tap does not load its JS. Android's agent notifications open a URL instead.
 */
export function watchLaunchNotification(onThread: (thread: ScopedThreadRef) => void): () => void {
  if (Platform.OS !== "ios" || !push) return () => {};
  const module = push;
  const emitter = requireOptionalNativeModule<LaunchNotificationEmitter>(
    "ExpoNotificationsEmitter",
  );
  if (emitter === null) return () => {};
  let stopped = false;
  const tell = async (response: NotificationResponse | null | undefined) => {
    const payload = response?.notification.request.trigger?.payload;
    if (!payload || response?.actionIdentifier !== DEFAULT_ACTION_IDENTIFIER) return;
    // An alert whose key is missing needs the network, which `installPushTaps` asks for it.
    const route = await module.alertRoute(payload);
    if (stopped || route === null || !("threadId" in route)) return;
    onThread({
      environmentId: EnvironmentId.make(route.environmentId),
      threadId: ThreadId.make(route.threadId),
    });
  };
  const watch = (response: NotificationResponse | null | undefined) =>
    void tell(response).catch(() => logDiagnostic("push.route"));
  const subscription = emitter.addListener("onDidReceiveNotificationResponse", watch);
  watch(emitter.getLastNotificationResponse?.());
  return () => {
    stopped = true;
    subscription.remove();
  };
}
