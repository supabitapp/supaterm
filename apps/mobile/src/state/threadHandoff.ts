import { useAtomValue } from "@effect/atom-react";
import { supportsThreadHandoff } from "@supaterm/client-runtime/link-request";
import { createThreadHandoffEnvironmentAtoms } from "@supaterm/client-runtime/state/peerLinks";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentServerConfigsAtom } from "./server";

export const threadHandoffEnvironment = createThreadHandoffEnvironmentAtoms(connectionAtomRuntime);

export function useCanMoveThreads(environmentId: EnvironmentId | null): boolean {
  const permitted = useAtomValue(threadHandoffEnvironment.start.permissionAtom(environmentId));
  return useAtomValue(
    environmentServerConfigsAtom,
    (configs) =>
      permitted &&
      supportsThreadHandoff(environmentId === null ? undefined : configs.get(environmentId)),
  );
}
