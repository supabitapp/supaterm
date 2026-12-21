import type { EnvironmentId } from "@supaterm/contracts";
import { useGT } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { environmentCatalog } from "../connection/catalog";
import { connectPairing } from "../connection/onboarding";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { linkOnConnect } from "../state/linkOnConnect";
import { useAtomCommand } from "../state/use-atom-command";

export function useConnectEnvironment() {
  const gt = useGT();
  const pair = useAtomCommand(connectPairing, { reportFailure: false });

  const setupAccess = async (sourceId: EnvironmentId, targetId: EnvironmentId) => {
    const outcome = await linkOnConnect(sourceId, targetId);
    if (outcome === "linked" || outcome === "skipped") return;
    toastManager.add({
      type: "warning",
      title: gt`Agent access`,
      description:
        outcome === "no-address"
          ? gt`Agents need an HTTPS, Tailscale, or Encrypted Relay address for this environment.`
          : gt`Could not set up agent access. Try again in the environment’s Permissions.`,
    });
  };

  return {
    agentAccessNotice: (source: string) =>
      gt`Full access lets agents on ${{ source }} use the new environment even when the app is closed. Manage access in Permissions.`,
    connectPairing: async ({
      linkFrom,
      ...input
    }: Parameters<typeof pair>[0] & { linkFrom: EnvironmentId | null }) => {
      const saved = linkFrom && appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries;
      const result = await pair(input);
      if (
        result._tag === "Success" &&
        linkFrom &&
        saved &&
        linkFrom !== result.value &&
        !saved.has(result.value)
      )
        void setupAccess(linkFrom, result.value);
      return result;
    },
    notifyConnected: () =>
      toastManager.add({
        type: "success",
        title: gt`Environment connected`,
        description: gt`The environment is saved and will reconnect on app startup.`,
      }),
  };
}
