import type { PairingFleetOutcome } from "@supaterm/client-runtime/connection";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { useGT } from "gt-react";
import { createElement } from "react";

import { PairingFleetText } from "../components/PairingFleetText";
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
    if (outcome !== "failed") return;
    toastManager.add({
      type: "warning",
      title: gt`Couldn’t grant agent access`,
      description: gt`Open Permissions for this environment and try again.`,
    });
  };

  return {
    connectPairing: async (input: Parameters<typeof pair>[0]) => {
      const sourceId = appAtomRegistry.get(localLinkSourceAtom);
      if (sourceId === null || input.expectedEnvironmentId !== undefined) return pair(input);
      const saved = appAtomRegistry.get(environmentCatalog.catalogValueAtom).entries;
      const result = await pair(input);
      if (result._tag === "Failure") return result;
      const { environmentId, fleet } = result.value;
      // A link made here would outlast the fleet's access, which signing out is meant to end.
      if (fleet?._tag !== "joined" && sourceId !== environmentId && !saved.has(environmentId)) {
        void setupAccess(sourceId, environmentId);
      }
      return result;
    },
    notifyConnected: (fleet?: PairingFleetOutcome) =>
      toastManager.add({
        type: fleet?._tag === "single-computer" ? "warning" : "success",
        title: gt`Environment connected`,
        ...(fleet === undefined
          ? {}
          : { description: createElement(PairingFleetText, { outcome: fleet }) }),
      }),
  };
}
