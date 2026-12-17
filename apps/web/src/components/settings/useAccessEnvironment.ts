import { AuthAccessReadScope, AuthAccessWriteScope, type EnvironmentId } from "@supaterm/contracts";
import { useLocation } from "@tanstack/react-router";
import type { EnvironmentPresentation } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { resolveAccessEnvironmentId } from "./ConnectionsSettings.logic";

export function useAccessEnvironment(
  environments: readonly EnvironmentPresentation[],
  primaryEnvironmentId: EnvironmentId | null,
) {
  const selected = useLocation({
    select: (location) => location.state.settingsAccessEnvironmentId ?? null,
  });
  const candidates = environments.filter(
    (environment) =>
      environment.environmentId === primaryEnvironmentId || environment.entry.enabled,
  );
  const accessEnvironmentId = resolveAccessEnvironmentId({
    primaryEnvironmentId,
    environments: candidates.map((environment) => ({
      environmentId: environment.environmentId,
      connected: environment.connection.phase === "connected",
    })),
    selected,
  });
  const canReadAccess = useEnvironmentScope(accessEnvironmentId, AuthAccessReadScope);
  const canWriteAccess = useEnvironmentScope(accessEnvironmentId, AuthAccessWriteScope);
  return {
    candidates,
    accessEnvironmentId,
    isPrimaryAccess: accessEnvironmentId !== null && accessEnvironmentId === primaryEnvironmentId,
    canReadAccess,
    canWriteAccess,
    canAccessClients: canReadAccess || canWriteAccess,
  };
}
