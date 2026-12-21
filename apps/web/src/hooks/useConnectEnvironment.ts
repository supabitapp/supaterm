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
      title: gt`Couldn’t grant agent access`,
      description:
        outcome === "no-address"
          ? gt`Add an HTTPS, Tailscale, or Encrypted Relay address.`
          : gt`Open Permissions for this environment and try again.`,
    });
  };

  return {
    agentAccessNotice: (source: string) =>
      gt`With full access, agents on ${{ source }} can use this environment even after you close the app. Change this in Permissions.`,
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
      }),
  };
}
