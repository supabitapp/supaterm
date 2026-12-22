import { useAtomValue } from "@effect/atom-react";
import { canShareWithGuest, guestShareLevels } from "@supaterm/client-runtime/state/guest-share";
import { AuthOrchestrationOperateScope, type EnvironmentId } from "@supaterm/contracts";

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

export function useGuestShareLevels(environmentId: EnvironmentId | null) {
  const canCreate = useAtomValue(serverEnvironment.createGuestShare.permissionAtom(environmentId));
  const mayOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const config = useAtomValue(environmentServerConfigsAtom, (configs) =>
    environmentId === null ? undefined : configs.get(environmentId),
  );
  return guestShareLevels(canCreate, mayOperate, config);
}
