import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Result from "effect/Result";
import { getMessages, msg } from "gt-react";
import { useEffect, useState } from "react";

import { hasFleetPairing, takeFleetPairing } from "../fleetPairing";
import { usePrimaryEnvironmentId } from "../state/environments";
import { fleetEnvironment, pairThisAppWithFleet } from "../state/fleet";
import { PairingFleetText } from "./PairingFleetText";
import { stackedThreadToast, toastManager } from "./ui/toast";

async function joinFleet(environmentId: EnvironmentId) {
  const paired = await pairThisAppWithFleet(environmentId);
  const m = await getMessages();
  if (Result.isFailure(paired)) {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg("This app paired with this computer only")),
        description: m(
          msg`${{ reason: errorDisplayMessage(paired.failure, m) ?? String(paired.failure) }} You can try again in Settings → Environments → Fleet.`,
        ),
      }),
    );
    return;
  }
  const { fleet } = paired.success;
  if (fleet === undefined) return;
  toastManager.add(
    stackedThreadToast({
      type: fleet._tag === "joined" ? "success" : "warning",
      title: m(msg("App paired")),
      description: <PairingFleetText outcome={fleet} />,
    }),
  );
}

/** Finishes joining a fleet once the browser that opened its invitation has signed in. */
export function FleetPairingCoordinator() {
  const [wanted] = useState(hasFleetPairing);
  const environmentId = usePrimaryEnvironmentId();
  return wanted && environmentId !== null ? (
    <JoinFleetWhenAllowed environmentId={environmentId} />
  ) : null;
}

function JoinFleetWhenAllowed({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const allowed = useAtomValue(fleetEnvironment.invite.permissionAtom(environmentId));
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- continues the pairing that the page load interrupted, once its connection is ready
  useEffect(() => {
    if (allowed && takeFleetPairing()) void joinFleet(environmentId);
  }, [allowed, environmentId]);
  return null;
}
