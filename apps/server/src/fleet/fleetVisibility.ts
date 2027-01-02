import { type AuthEnvironmentScope, AuthStandardClientScopes } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { PeerLinkThreadReadError } from "@supaterm/contracts/peerLink";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type * as PeerLinks from "../peer/PeerLinks.ts";

/**
 * Keeps the fleet from a client with less than full access. Reading this computer's threads must
 * not become reading the whole fleet's, as a link made by hand for everyone here allows.
 */
export const fleetVisibility = (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  links: Pick<PeerLinks.PeerLinks["Service"], "names" | "get">,
) => {
  const full = AuthStandardClientScopes.every((scope) => scopes.includes(scope));
  return {
    links: <Link extends { readonly fleet?: true }>(listed: ReadonlyArray<Link>) =>
      full ? listed : listed.filter((link) => link.fleet !== true),
    /** `listed` without the fleet's computers, for lists that do not say which those are. */
    environments: Effect.fn("fleetVisibility.environments")(function* <
      Listed extends { readonly environmentId: EnvironmentId },
    >(listed: ReadonlyArray<Listed>) {
      if (full) return listed;
      const names = yield* links.names.pipe(Effect.orElseSucceed(() => []));
      const byHand = new Set(
        names.flatMap((name) => (name.fleet === true ? [] : [name.environmentId])),
      );
      return listed.filter(({ environmentId }) => byHand.has(environmentId));
    }),
    requireReadable: Effect.fn("fleetVisibility.requireReadable")(function* (
      environmentId: EnvironmentId,
    ) {
      if (full) return;
      const link = yield* links.get(environmentId).pipe(Effect.orElseSucceed(() => Option.none()));
      if (Option.isSome(link) && link.value.fleet !== true) return;
      return yield* new PeerLinkThreadReadError({
        reason: "unknown_link",
        label: null,
        message: "This environment has no link to that one.",
      });
    }),
  };
};
