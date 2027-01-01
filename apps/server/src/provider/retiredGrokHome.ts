import type { ProviderInstanceConfig } from "@supaterm/contracts/providerInstance";
import { mergeProviderInstanceEnvironment } from "@supaterm/provider-core/server/instanceEnvironment";
import { expandHomePath } from "@supaterm/provider-core/server/pathExpansion";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

/** Where a saved instance of the retired Grok CLI provider kept its sessions. */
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

/** Where the retired Grok CLI provider linked skills, which also followed the instance's `HOME`. */
export const retiredGrokSkillDirectory = Effect.fn("retiredGrokSkillDirectory")(function* (
  instance: Pick<ProviderInstanceConfig, "environment">,
) {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const environment = yield* mergeProviderInstanceEnvironment(
    instance.environment,
    yield* HostProcess.Environment,
  );
  return path.resolve(
    environment.GROK_HOME?.trim() ||
      path.join(environment.HOME || environment.USERPROFILE || home, ".grok"),
    "skills",
  );
});
