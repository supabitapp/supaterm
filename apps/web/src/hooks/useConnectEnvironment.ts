import type { EnvironmentId } from "@supaterm/contracts";
import { useGT } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { environmentCatalog } from "../connection/catalog";
import { connectPairing } from "../connection/onboarding";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { linkOnConnect, localLinkSourceAtom } from "../state/linkOnConnect";
import { useAtomCommand } from "../state/use-atom-command";

export function useConnectEnvironment() {
  const gt = useGT();
  const pair = useAtomCommand(connectPairing, { reportFailure: false });

  const setupAccess = async (sourceId: EnvironmentId, targetId: EnvironmentId) => {
    const outcome = await linkOnConnect(sourceId, targetId);
    if (outcome === "linked" || outcome === "skipped") return;
    toastManager.add({
      type: "warning",
      title: gt`Couldn’t grant agent access`,
      description:
        outcome === "no-address"
          ? gt`Add an HTTPS, Tailscale, or Encrypted Relay address.`
          : gt`Open Permissions for this environment and try again.`,
    });
  };

  return {
    connectPairing: async (input: Parameters<typeof pair>[0]) => {
      const sourceId = appAtomRegistry.get(localLinkSourceAtom);
      if (sourceId === null || input.expectedEnvironmentId !== undefined) return pair(input);
      const saved = appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries;
      const result = await pair(input);
      if (result._tag === "Success" && sourceId !== result.value && !saved.has(result.value)) {
        void setupAccess(sourceId, result.value);
      }
      return result;
    },
    notifyConnected: () =>
      toastManager.add({
        type: "success",
        title: gt`Environment connected`,
      }),
  };
}
