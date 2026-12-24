import { canShareWithGuest } from "@supaterm/client-runtime/state/guest-share";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { environmentPresentations } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";

/** Whether this environment offers "Open on another device". The server refuses links otherwise. */
export const canShareWithGuestAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    canShareWithGuest(
      get(serverEnvironment.createGuestShare.permissionAtom(environmentId)),
      get(environmentPresentations.serverConfigsAtom).get(environmentId),
    ),
  ).pipe(Atom.withLabel(`guest-share:available:${environmentId}`)),
);
