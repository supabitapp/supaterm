import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import type { EnvironmentId } from "@supaterm/contracts";
import native from "@supaterm/mobile-push";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";
import { environmentCatalog } from "../../connection/catalog";
import { logDiagnostic } from "../../lib/diagnosticLog";
import { appAtomRegistry } from "../../state/atom-registry";
import { pushPreferences } from "./subscriptions";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { workspaceConnections } from "../../state/workspace";
import {
  gateway,
  pushCommand,
  refreshPush,
  retireSubscriptions,
  updateDeviceToken,
} from "./mobilePush";

export function installPushTaps(navigate: (href: string) => void) {
  if (Platform.OS !== "ios" || !native || !gateway) return () => {};
  const module = native;
  const drain = async () => {
    const tap = await module.takeTap();
    if (tap)
      navigate(
        `/threads/${encodeURIComponent(tap.environmentId)}/${encodeURIComponent(tap.threadId)}`,
      );
  };
  const subscription = module.addListener("onTap", () => void drain());
  void drain();
  return () => subscription.remove();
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

function RefreshRegistration({ id }: { id: EnvironmentId }) {
  const preferences = useAtomValue(pushPreferences);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- apply device preferences to each newly connected host
  useEffect(() => {
    if (preferences?.enabled) refresh(id);
  }, [preferences, id]);
  return null;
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
    const device = native?.addListener("onToken", ({ token }) => {
      updateDeviceToken(token);
      refreshAll();
    });
    return () => {
      app.remove();
      device?.remove();
    };
  }, [catalog, network]);
  if (!gateway || !catalog.isReady) return null;
  return environments.map(({ environmentId: id }) => <RefreshRegistration key={id} id={id} />);
}
