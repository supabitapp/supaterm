import { useAtomValue } from "@effect/atom-react";
import {
  canShareWithGuest,
  guestLinkPause,
  guestShareLevels,
} from "@supaterm/client-runtime/state/guest-share";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";

import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";

/**
 * Whether this environment offers "Open on another device": the user may create links there, and its
 * Guest links beta is on (Settings > Labs). The server refuses links while the beta is off.
 * Guests are remote, so a policy that disallows remote clients hides sharing too.
 */
export function useCanShareWithGuest(environmentId: EnvironmentId | null): boolean {
  const permitted = useAtomValue(serverEnvironment.createGuestShare.permissionAtom(environmentId));
  return useAtomValue(environmentServerConfigsAtom, (configs) =>
    canShareWithGuest(permitted, environmentId === null ? undefined : configs.get(environmentId)),
  );
}

function useGuestShareConfig(environmentId: EnvironmentId | null) {
  return useAtomValue(environmentServerConfigsAtom, (configs) =>
    environmentId === null ? undefined : configs.get(environmentId),
  );
}

/** Why the environment's links do not work now, or null. */
export const useGuestLinkPause = (environmentId: EnvironmentId | null) =>
  guestLinkPause(useGuestShareConfig(environmentId));

export const useGuestLinkDurations = (environmentId: EnvironmentId | null) =>
  useGuestShareConfig(environmentId)?.environment.capabilities.guestLinkDurations === true;

export function useGuestShareLevels(environmentId: EnvironmentId | null) {
  const canCreate = useAtomValue(serverEnvironment.createGuestShare.permissionAtom(environmentId));
  const mayOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const config = useGuestShareConfig(environmentId);
  return guestShareLevels(canCreate, mayOperate, config);
}
