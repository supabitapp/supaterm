import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import type { EnvironmentId } from "@supaterm/contracts";
import { activityResultRetentionMs } from "@supaterm/shared/mobilePush";
import native from "@supaterm/mobile-push";
import * as Notifications from "expo-notifications";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";
import { environmentCatalog } from "../../connection/catalog";
import { logDiagnostic } from "../../lib/diagnosticLog";
import { appAtomRegistry } from "../../state/atom-registry";
import { activePushHosts, pushPreferences, lastSend } from "./subscriptions";
import { environmentPresentations } from "../../state/presentation";
import { hasLiveActivity, isSnoozed } from "@supaterm/shared/orchestrationV2PendingBackgroundWork";
import * as Option from "effect/Option";
import { environmentShell } from "../../state/shell";
import { serverEnvironment } from "../../state/server";
import { workspaceConnections } from "../../state/workspace";
import {
  gateway,
  pushCommand,
  refreshPush,
  refreshActivity,
  primeActivity,
  retireSubscriptions,
  listenForTokenRotation,
} from "./mobilePush";

export function installPushTaps(navigate: (href: string) => void) {
  if (Platform.OS !== "ios" || !native || !gateway) return () => {};
  const module = native;
  async function route({ request: { trigger } }: Notifications.Notification) {
    if (!trigger || !("payload" in trigger) || !trigger.payload) return null;
    return module.alertRoute(trigger.payload);
  }
  Notifications.setNotificationHandler({
    async handleNotification(notification) {
      const visible = await route(notification).then(
        (tap) => tap?.visible,
        () => logDiagnostic("push.route"),
      );
      const show = AppState.currentState !== "active" || !visible;
      return {
        shouldShowBanner: show,
        shouldPlaySound: show,
        shouldShowList: show,
        shouldSetBadge: false,
      };
    },
  });

  const handled: string[] = [];
  const open = async (response: Notifications.NotificationResponse) => {
    const { identifier } = response.notification.request;
    if (handled.includes(identifier)) return;
    if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER) {
      const tap = await route(response.notification);
      if (tap)
        navigate(
          `/threads/${encodeURIComponent(tap.environmentId)}/${encodeURIComponent(tap.threadId)}`,
        );
    }
    handled.push(identifier);
    if (handled.length > 32) handled.shift();
    if (Notifications.getLastNotificationResponse()?.notification.request.identifier === identifier)
      Notifications.clearLastNotificationResponse();
  };
  let queue = Promise.resolve();
  const handle = (response: Notifications.NotificationResponse) => {
    queue = queue.then(() => open(response)).catch(() => logDiagnostic("push.tap"));
  };
  const replay = () => {
    const last = Notifications.getLastNotificationResponse();
    if (last) handle(last);
  };
  const subscription = Notifications.addNotificationResponseReceivedListener(handle);
  const app = AppState.addEventListener("change", (state) => state === "active" && replay());
  replay();
  return () => {
    subscription.remove();
    app.remove();
    Notifications.setNotificationHandler(null);
  };
}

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

const hasWork = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    if (Platform.OS !== "ios") return true;
    const shell = get(environmentShell.stateValueAtom(id));
    if (shell.status !== "live" || Option.isNone(shell.snapshot)) return null;
    const now = Date.now();
    const { threads, projects } = shell.snapshot.value;
    return threads.some((source) => {
      if (!hasLiveActivity(source, now)) return false;
      let root = source;
      for (let depth = 0; root.lineage.relationshipToParent === "subagent"; depth++) {
        if (depth >= threads.length) return false;
        const parent = threads.find((thread) => thread.id === root.lineage.parentThreadId);
        if (!parent || parent.archivedAt || parent.deletedAt) return false;
        root = parent;
      }
      return (
        !isSnoozed({ ...root, pendingRuntimeRequest: source.pendingRuntimeRequest }, now) &&
        projects.some((project) => project.id === root.projectId && !project.archivedAt)
      );
    });
  }),
);

function LiveActivity({ id, keyId }: { id: EnvironmentId; keyId: string }) {
  const working = useAtomValue(hasWork(id));
  const sent = useAtomValue(lastSend(id), (at) => (working ? 0 : at));
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- bind a rotating OS activity token to the connected environment
  useEffect(() => {
    let current = true;
    if (!working) {
      if (sent && Date.now() - sent < 5000) {
        void primeActivity(id, keyId).catch(() => logDiagnostic("push.activity"));
      }
      if (working === null) return;
      const idle = setTimeout(() => {
        void refreshActivity(id, false, () => current).catch(() => logDiagnostic("push.activity"));
      }, activityResultRetentionMs + 15_000);
      return () => {
        current = false;
        clearTimeout(idle);
      };
    }
    let latest: ReturnType<typeof refreshActivity> | undefined;
    let retrySpent = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = () => {
      clearTimeout(timer);
      const attempt = refreshActivity(id, true, () => current);
      latest = attempt;
      void attempt.then(
        (result) => {
          if (attempt === latest && result === "bound") retrySpent = false;
        },
        () => {
          logDiagnostic("push.activity");
          if (attempt !== latest || retrySpent) return;
          timer = setTimeout(() => {
            retrySpent = true;
            sync();
          }, 15_000);
        },
      );
    };
    sync();
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        retrySpent = false;
        sync();
      }
    });
    const listener =
      Platform.OS === "ios" ? native?.addListener("onActivityToken", sync) : undefined;
    return () => {
      current = false;
      latest = undefined;
      clearTimeout(timer);
      app.remove();
      listener?.remove();
    };
  }, [id, working, keyId, sent]);
  return null;
}

function RefreshRegistration({ id }: { id: EnvironmentId }) {
  const preferences = useAtomValue(pushPreferences);
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(id),
    (config) =>
      config?.mobilePushActivity === true &&
      (Platform.OS !== "ios" || config.mobilePushActivityFormat === "grouped-v2"),
  );
  const keyId = useAtomValue(activePushHosts, (hosts) => hosts.get(id));
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- apply device preferences to each newly connected host
  useEffect(() => {
    if (!preferences?.enabled) return;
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
  }, [preferences, id]);
  return preferences?.enabled && preferences.live && supported && keyId ? (
    <LiveActivity id={id} keyId={keyId} />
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
    if (network !== "offline" || !appAtomRegistry.get(pushPreferences)) retire();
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
    };
  }, [catalog, network]);
  if (!gateway || !catalog.isReady) return null;
  return environments.map(({ environmentId: id }) => <RefreshRegistration key={id} id={id} />);
}
