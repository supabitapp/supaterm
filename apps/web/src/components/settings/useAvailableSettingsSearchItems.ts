import { phoneAlertHoldTargets } from "@supaterm/client-runtime/phone-alert-hold";
import { AuthEnvironmentMaintainScope } from "@supaterm/contracts/auth";

import { isElectron } from "~/env";
import { isLocalEnvironmentDisabled } from "~/localEnvironment";
import { desktopWslStateAtom } from "~/state/desktopWslState";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { useFleetAvailable } from "~/state/fleet";
import { usePeerLinkHosts } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAccessEnvironment } from "./useAccessEnvironment";
import { isWslSettingsRowVisible } from "./ConnectionsSettings.logic";
import { isProviderSettingsEnvironmentAvailable } from "@supaterm/client-runtime/provider-instance-settings";
import {
  filterAvailableSettingsSearchItems,
  getThreadAutoMarkDoneSearchAvailability,
} from "./settingsSearch";

/** Any environment whose server supports secret providers; gates the Secrets page, nav and search. */
export function useHasSecretProvidersEnvironment() {
  const { environments } = useEnvironments();
  return environments.some(
    (environment) => environment.serverConfig?.secretProviderSettings === true,
  );
}

export function useAvailableSettingsSearchItems() {
  const { environments } = useEnvironments();
  // Explicit booleans keep flags out of the filter cache so environment updates do not rebuild the list.
  const hasEnvironment =
    environments.some((environment) => environment.serverConfig !== null) === true;
  const hasProviderSettingsEnvironment =
    environments.some((environment) =>
      isProviderSettingsEnvironmentAvailable({
        connectionPhase: environment.connection.phase,
        hasServerConfig: environment.serverConfig !== null,
      }),
    ) === true;
  // Any machine that offers it; the row then shows for a settings scope where all selected ones do.
  const hasFastWorktreeCheckoutEnvironment =
    environments.some(
      (environment) =>
        environment.connection.phase === "connected" &&
        environment.serverConfig?.environment.capabilities.fastWorktreeCheckout === true,
    ) === true;
  const hasDeleteOldToolCallsEnvironment = environments.some(
    (environment) =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.capabilities.deleteOldToolCalls === true,
  );
  const hasPhoneAlertHoldEnvironment = phoneAlertHoldTargets(environments, () => true).length > 0;
  const hasPeerLinkHost = usePeerLinkHosts().length > 0;
  const hasFleet = useFleetAvailable();
  const hasSecretProvidersEnvironment = useHasSecretProvidersEnvironment();
  const hasThreadAutoMarkDone =
    getThreadAutoMarkDoneSearchAvailability(environments).eligibleEnvironmentIds.length > 0;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { canAccessClients } = useAccessEnvironment(environments, primaryEnvironmentId);
  const canMaintain = useEnvironmentScope(primaryEnvironmentId, AuthEnvironmentMaintainScope);
  const localEnvironmentDisabled = isLocalEnvironmentDisabled() === true;
  const canManageLocalBackend = !localEnvironmentDisabled && canMaintain;
  const desktopWsl = useEnvironmentQuery(
    isElectron && canManageLocalBackend ? desktopWslStateAtom : null,
  );
  const wslSettingsRowVisible =
    isWslSettingsRowVisible({ state: desktopWsl.data, error: desktopWsl.error }) === true;

  return filterAvailableSettingsSearchItems({
    hasEnvironment,
    canAccessClients,
    hasProviderSettingsEnvironment,
    canManageLocalBackend,
    isWslSettingsRowVisible: wslSettingsRowVisible,
    hasThreadAutoMarkDone,
    hasFastWorktreeCheckoutEnvironment,
    hasDeleteOldToolCallsEnvironment,
    hasPhoneAlertHoldEnvironment,
    hasPeerLinkHost,
    hasFleet,
    hasToolApprovals: environments.some(
      (environment) => environment.serverConfig?.settings.codexMcpToolApprovals.length,
    ),
    hasPrimaryEnvironment: primaryEnvironmentId !== null,
    hasSecretProvidersEnvironment,
    hasAgentMcpServerUpdates: environments.some(
      ({ serverConfig }) => serverConfig?.environment.capabilities.agentMcpServerUpdates === true,
    ),
  });
}
