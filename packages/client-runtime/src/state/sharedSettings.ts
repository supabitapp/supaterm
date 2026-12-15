import type { EnvironmentConnectionPhase } from "../connection/presentation.ts";

export function supportsSharedSettingsSync(environment: {
  readonly connection: { readonly phase: EnvironmentConnectionPhase };
  readonly serverConfig: unknown;
}): boolean {
  return environment.connection.phase === "connected" && environment.serverConfig != null;
}
