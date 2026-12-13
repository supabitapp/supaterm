import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@supaterm/contracts";
import native from "@supaterm/mobile-push";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";
import { environmentCatalog } from "../../connection/catalog";
import { logDiagnostic } from "../../lib/diagnosticLog";
import { appAtomRegistry } from "../../state/atom-registry";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { gateway, pushCommand, refreshPush, retireSubscriptions } from "./mobilePush";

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

function RefreshRegistration({ id }: { id: EnvironmentId }) {
  const allowed = useAtomValue(pushCommand.permissionAtom(id));
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- renews the gateway registration after token rotation, reconnect and foregrounding
  useEffect(() => {
    if (!allowed || !native) return;
    const refresh = (token?: string) => {
      void refreshPush(id, token).catch(() => logDiagnostic("push.enrollment"));
    };
    refresh();
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    const device = native.addListener("onToken", (data) => refresh(data.token));
    return () => {
      app.remove();
      device.remove();
    };
  }, [allowed, id]);
  return null;
}

export function PushCoordinator() {
  const environments = useWorkspaceEnvironments();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- gateway revocation survives removing a saved environment while offline
  useEffect(() => {
    if (!gateway || !catalog.isReady) return;
    const retire = () =>
      void retireSubscriptions(() => {
        const current = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
        return current.isReady ? current.entries : null;
      }).catch(() => logDiagnostic("push.revocation"));
    retire();
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") retire();
    });
    return () => app.remove();
  }, [catalog]);
  if (!gateway || !catalog.isReady) return null;
  return environments.map((env) =>
    env.isEnabled && env.connectionState === "connected" ? (
      <RefreshRegistration key={env.environmentId} id={env.environmentId} />
    ) : null,
  );
}
