import type { ProviderInstanceConfig } from "@supaterm/contracts/providerInstance";
import { mergeProviderInstanceEnvironment } from "@supaterm/provider-core/server/instanceEnvironment";
import { expandHomePath } from "@supaterm/provider-core/server/pathExpansion";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

/** Where a saved instance of the retired Grok CLI provider kept its sessions and skills. */
export const retiredGrokHome = Effect.fn("retiredGrokHome")(function* (
  instance: Pick<ProviderInstanceConfig, "environment">,
) {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const environment = yield* mergeProviderInstanceEnvironment(
    instance.environment?.filter(({ name }) => name.toUpperCase() === "GROK_HOME"),
    yield* HostProcess.Environment,
  );
  return path.resolve(
    expandHomePath(environment.GROK_HOME?.trim() || path.join(home, ".grok"), home),
  );
});
