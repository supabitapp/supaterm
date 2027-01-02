export { setBackgroundUse } from "./backgroundUse.ts";
export * from "./catalog.ts";
export * from "./diagnosis.ts";
export * as Connectivity from "./connectivity.ts";
export * as CredentialStore from "./credentialStore.ts";
export { type ConnectionDriverProgress, type EnvironmentConnectionLease } from "./driver.ts";
export * from "./errors.ts";
export * from "./hostFreeze.ts";
export * as Connection from "./layer.ts";
export * from "./model.ts";
export * as ConnectionOnboarding from "./onboarding.ts";
export * from "./presentation.ts";
export * as ProfileStore from "./profileStore.ts";
export * as EnvironmentRegistry from "./registry.ts";
// Flat so consumers' inferred types can name them.
export { EnvironmentNotRegisteredError, PlatformEnvironmentRemovalError } from "./registry.ts";
export * as EnvironmentSupervisor from "./supervisor.ts";
export type { PairingFleetOutcome, PairingOutcome } from "./onboarding.ts";
export * as Wakeups from "./wakeups.ts";

// Flat so consumers' inferred command types can name it.
export { OutdatedHostUpdateError } from "./outdatedHostUpdate.ts";
export * from "./routes.ts";
// Flat so the shared session atoms' inferred types can name their result.
export { connectionRouteLatencyLabel, type ConnectionRouteLatency } from "./routeLatency.ts";
