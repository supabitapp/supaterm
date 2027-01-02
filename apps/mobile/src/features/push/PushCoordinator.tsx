import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import native from "@supaterm/mobile-push";
import { requireOptionalNativeModule } from "expo";
import * as Notifications from "expo-notifications";
import { useLocale } from "gt-react-native";
import { useEffect, useState } from "react";
import { AppState, Platform } from "react-native";
import { environmentCatalog } from "../../connection/catalog";
import { logDiagnostic } from "../../lib/diagnosticLog";
import { whenRootNavigationReady } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { onThreadOutboxEnqueue } from "../../state/thread-outbox";
import {
  activePushHosts,
  lastSend,
  liveBinding,
  noteActivitySend,
  pushPreferences,
} from "./subscriptions";
import { liveActivityEnvironmentAtom, liveActivityShows } from "./liveActivityEnvironment";
import { environmentPresentations } from "../../state/presentation";
import { liveActivityPreview } from "../../widgets/agentActivitySnapshot";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { environmentShell } from "../../state/shell";
import { serverEnvironment } from "../../state/server";
import { workspaceConnections } from "../../state/workspace";
import {
  type ActivityIntent,
  GatewayRefused,
  gateway,
  pushCommand,
  refreshPush,
  supportsLiveUpdates,
  refreshActivity,
  recoverPushKeys,
  recoverPushTap,
  repairPush,
  retireSubscriptions,
  listenForTokenRotation,
} from "./mobilePush";

export function installPushTaps(navigate: (href: string) => void) {
  if (Platform.OS !== "ios" || !native || !gateway) return () => {};
  const module = native;
  function payload({ request: { trigger } }: Notifications.Notification) {
    return trigger && "payload" in trigger ? trigger.payload : null;
  }
  Notifications.setNotificationHandler({
    async handleNotification(notification) {
      const info = payload(notification);
      const tap = info
        ? await module.alertRoute(info).catch(() => logDiagnostic("push.route"))
        : null;
      const visible = tap && "visible" in tap && tap.visible;
      const show = AppState.currentState !== "active" || !visible;
      return {
        shouldShowBanner: show,
        shouldPlaySound: show,
        shouldShowList: show,
        shouldSetBadge: false,
      };
    },
  });

  type Intent = {
    response: Notifications.NotificationResponse;
    state: "idle" | "running" | "retry";
  };
  const seen: string[] = [];
  let pending: Intent | undefined;
  let recovery: { next?: Intent } | undefined;
  let restoring = false;
  let navigationReady = false;
  let stopped = false;

  async function open(intent: Intent) {
    const { notification, actionIdentifier } = intent.response;
    const { identifier } = notification.request;
    const info = payload(notification);
    const fast =
      info && actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER
        ? await module.alertRoute(info)
        : null;
    if (pending !== intent) return;
    let tap = fast;
    if (info && fast && "keyId" in fast) {
      if (recovery) {
        recovery.next = intent;
        return;
      }
      recovery = {};
      try {
        const recovered = await recoverPushTap(info, fast.keyId);
        if (pending !== intent || recovered === undefined) return;
        tap = recovered;
      } finally {
        const next = recovery.next;
        recovery = undefined;
        if (next && next === pending) attempt(next);
      }
    }
    const last = Notifications.getLastNotificationResponse();
    if (last && last.notification.request.identifier !== identifier && handle(last)) return;
    if (tap && "threadId" in tap) {
      const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
      if (
        appAtomRegistry.get(pushPreferences)?.enabled !== false &&
        (!catalog.isReady || catalog.entries.get(tap.environmentId as EnvironmentId)?.enabled)
      ) {
        if (!navigationReady) return;
        navigate(
          `/threads/${encodeURIComponent(tap.environmentId)}/${encodeURIComponent(tap.threadId)}`,
        );
      }
    }
    if (pending !== intent) return;
    pending = undefined;
    if (Notifications.getLastNotificationResponse()?.notification.request.identifier === identifier)
      Notifications.clearLastNotificationResponse();
  }

  function attempt(intent: Intent) {
    if (intent.state !== "idle") {
      intent.state = "retry";
      return;
    }
    intent.state = "running";
    void open(intent)
      .catch(() => logDiagnostic("push.tap"))
      .finally(() => {
        const retry = intent.state === "retry";
        intent.state = "idle";
        if (retry && pending === intent) attempt(intent);
      });
  }

  function handle(response: Notifications.NotificationResponse) {
    const { identifier } = response.notification.request;
    if (stopped || seen.includes(identifier)) return false;
    seen.push(identifier);
    if (seen.length > 32) seen.shift();
    if (recovery) delete recovery.next;
    pending = { response, state: "idle" };
    attempt(pending);
    return true;
  }

  function available() {
    if (stopped) return;
    const last = Notifications.getLastNotificationResponse();
    if ((!last || !handle(last)) && pending) attempt(pending);
    if (!appAtomRegistry.get(environmentCatalog.catalogValueAtom).isReady || restoring) return;
    restoring = true;
    void recoverPushKeys()
      .catch(() => logDiagnostic("push.enrollment"))
      .finally(() => {
        restoring = false;
      });
  }

  const subscription = Notifications.addNotificationResponseReceivedListener(handle);
  const app = AppState.addEventListener("change", (state) => {
    if (state === "active") available();
  });
  const protectedData = requireOptionalNativeModule<{
    addListener(event: "protectedDataAvailable", listener: () => void): { remove(): void };
  }>("SupatermNativeControls")?.addListener("protectedDataAvailable", available);
  const unsubscribe = appAtomRegistry.subscribe(environmentCatalog.catalogValueAtom, (catalog) => {
    if (catalog.isReady) available();
  });
  whenRootNavigationReady(() => {
    navigationReady = true;
    if (pending) attempt(pending);
  });
  available();
  return () => {
    stopped = true;
    pending = undefined;
    if (recovery) delete recovery.next;
    unsubscribe();
    subscription.remove();
    app.remove();
    protectedData?.remove();
    Notifications.setNotificationHandler(null);
  };
}

/** Keeps a thread's Live Activity wanted after a send, also before `PushCoordinator` mounts. */
export const installActivitySends = () =>
  gateway
    ? onThreadOutboxEnqueue((message) => noteActivitySend(message.environmentId, message.threadId))
    : () => {};

export const eligiblePushHosts = Atom.make((get) =>
  get(workspaceConnections.environmentsAtom).filter(
    (env) =>
      env.isEnabled &&
      env.connectionState === "connected" &&
      !get(environmentPresentations.presentationAtom(env.environmentId))?.entry
        .serverUpdateRequired &&
      get(serverEnvironment.configValueAtom(env.environmentId))?.mobilePush === true &&
      get(pushCommand.permissionAtom(env.environmentId)),
  ),
);

const activityPreview = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    if (Platform.OS !== "ios") return null;
    const shell = get(environmentShell.stateValueAtom(id));
    if (shell.status !== "live") return null;
    return liveActivityPreview(Option.getOrNull(shell.snapshot), Date.now());
  }),
);

const armedMs = 90_000;
const isGatewayRefusal = Schema.is(GatewayRefused);
const retryMs = 15_000;

function LiveActivity({ id, keyId }: { id: EnvironmentId; keyId: string }) {
  const working = useAtomValue(
    activityPreview(id),
    (preview) => Platform.OS !== "ios" || preview !== null,
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- keep the native preview scoped to this connected environment
  useEffect(() => {
    if (!native?.setActivityPreview) return;
    const publish = (preview: string | null) => {
      void native?.setActivityPreview?.(keyId, preview).catch(() => logDiagnostic("push.activity"));
    };
    const stop = appAtomRegistry.subscribe(activityPreview(id), publish, { immediate: true });
    return () => {
      stop();
      publish(null);
    };
  }, [id, keyId]);
  const sent = useAtomValue(lastSend(id));
  const [lapsed, setLapsed] = useState(0);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- a Send keeps the card wanted for a fixed window of wall time
  useEffect(() => {
    const timer = setTimeout(() => setLapsed(sent), Math.max(0, sent + armedMs - Date.now()));
    return () => clearTimeout(timer);
  }, [sent]);
  const wanted = working || (sent > 0 && lapsed !== sent);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- bind a rotating OS activity token to the connected environment
  useEffect(() => {
    let current = true;
    const status = liveBinding(id);
    if (!wanted) {
      appAtomRegistry.set(status, "idle");
      return;
    }
    let latest: Promise<unknown> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let repaired = false;
    const sync = (intent: ActivityIntent) => {
      clearTimeout(timer);
      appAtomRegistry.set(status, "binding");
      const attempt = refreshActivity(id, intent, () => current);
      latest = attempt;
      void attempt.then(
        (result) => {
          if (attempt !== latest || !current) return;
          appAtomRegistry.set(status, result === "bound" ? "bound" : "retrying");
          if (result !== "bound") timer = setTimeout(() => sync("follow"), retryMs);
        },
        async (cause: unknown) => {
          logDiagnostic("push.activity");
          if (attempt !== latest || !current) return;
          appAtomRegistry.set(status, "retrying");
          if (isGatewayRefusal(cause) && cause.status === 403 && !repaired) {
            repaired = true;
            await repairPush(id).catch(() => logDiagnostic("push.enrollment"));
          }
          if (current) timer = setTimeout(() => sync("follow"), retryMs);
        },
      );
    };
    sync(Date.now() - sent < 5_000 ? "arm" : "follow");
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") sync("follow");
      else clearTimeout(timer);
    });
    const listener =
      Platform.OS === "ios"
        ? native?.addListener("onActivityToken", () => sync("follow"))
        : undefined;
    return () => {
      current = false;
      latest = undefined;
      clearTimeout(timer);
      app.remove();
      listener?.remove();
      appAtomRegistry.set(status, "idle");
    };
  }, [id, wanted, sent]);
  return null;
}

function RefreshRegistration({ id }: { id: EnvironmentId }) {
  const preferences = useAtomValue(pushPreferences);
  const locale = useLocale();
  const supported = useAtomValue(serverEnvironment.configValueAtom(id), supportsLiveUpdates);
  const keyId = useAtomValue(activePushHosts, (hosts) => hosts.get(id));
  const onCard = useAtomValue(liveActivityEnvironmentAtom, (filter) =>
    liveActivityShows(filter, id),
  );
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- apply device preferences and labels to each newly connected host
  useEffect(() => {
    if (!preferences?.enabled || !locale) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void refreshPush(id).catch(() => {
      logDiagnostic("push.enrollment");
      if (!stopped) timer = setTimeout(() => refresh(id), 65_000);
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [preferences, id, locale]);
  return preferences?.enabled && preferences.live && supported && onCard && keyId ? (
    <LiveActivity key={keyId} id={id} keyId={keyId} />
  ) : null;
}

function refresh(id: EnvironmentId) {
  void refreshPush(id).catch(() => logDiagnostic("push.enrollment"));
}

export function PushCoordinator() {
  const environments = useAtomValue(eligiblePushHosts);
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const network = useAtomValue(environmentCatalog.networkStatusValueAtom);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- gateway revocation survives removing a saved environment while offline
  useEffect(() => {
    if (!gateway || !catalog.isReady) return;
    const retire = () =>
      void retireSubscriptions(() => {
        const current = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
        return current.isReady ? current.entries : null;
      }).catch(() => logDiagnostic("push.revocation"));
    const stopFilter = appAtomRegistry.subscribe(
      liveActivityEnvironmentAtom,
      () => {
        if (network !== "offline" || !appAtomRegistry.get(pushPreferences)) retire();
      },
      { immediate: true },
    );
    const refreshAll = () => {
      if (appAtomRegistry.get(pushPreferences)?.enabled)
        appAtomRegistry.get(eligiblePushHosts).forEach((env) => refresh(env.environmentId));
    };
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        retire();
        refreshAll();
      }
    });
    const device = listenForTokenRotation(refreshAll);
    return () => {
      app.remove();
      device.remove();
      stopFilter();
    };
  }, [catalog, network]);
  if (!gateway || !catalog.isReady) return null;
  return environments.map(({ environmentId: id }) => <RefreshRegistration key={id} id={id} />);
}
