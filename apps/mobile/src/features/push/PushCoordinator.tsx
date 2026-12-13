import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@supaterm/contracts";
import native from "@supaterm/mobile-push";
import { useEffect } from "react";
import { AppState } from "react-native";
import { useWorkspaceEnvironments } from "../../state/workspace";
import { gateway, pushCommand, refreshPush } from "./mobilePush";

function RefreshRegistration({ id }: { id: EnvironmentId }) {
  const allowed = useAtomValue(pushCommand.permissionAtom(id));
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- renews the gateway registration after token rotation, reconnect and foregrounding
  useEffect(() => {
    if (!allowed || !native) return;
    let renewedAt = 0;
    const refresh = (token?: string) => {
      if (!token && Date.now() - renewedAt < 86400000) return;
      renewedAt = Date.now();
      void refreshPush(id, token).catch(() => {
        renewedAt = 0;
      });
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
  if (!gateway) return null;
  return environments.map((env) =>
    env.isEnabled && env.connectionState === "connected" ? (
      <RefreshRegistration key={env.environmentId} id={env.environmentId} />
    ) : null,
  );
}
