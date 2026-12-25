import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { isProviderAvailable, type ServerProvider } from "@supaterm/contracts/server";
import {
  resolveProjectProviderInstanceEnabled,
  type ServerSettings,
} from "@supaterm/contracts/settings";

import { getOnboardingProviderState } from "./providerReadiness.logic";

type ComputerSettings = Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;

// Ready agents first, then ones that need a sign-in or a look. Never ranked by vendor.
const FOUND_ORDER = { ready: 0, signIn: 1, attention: 2 } as const;
type FoundState = keyof typeof FOUND_ORDER;

const isFoundState = (state: string): state is FoundState => state in FOUND_ORDER;

const ACP_REGISTRY_DRIVER = ProviderDriverKind.make("acpRegistry");
// Dev servers register this free agent (see ProviderInstanceRegistryHydration.ts). It is always
// ready, so it would tell a new machine it is set up; it waits under More agents instead.
const DEV_REPLAY_INSTANCE_ID = ProviderInstanceId.make("devReplay");

/**
 * An agent's state for new threads on this computer. The server also lists agents that only some
 * projects turn on, lists an agent it could not load as off, which Turn on cannot fix, and can pass
 * a CLI whose version it knows is broken.
 */
export function welcomeAgentState(
  provider: ServerProvider,
  settings: ComputerSettings | null | undefined,
) {
  if (!isProviderAvailable(provider)) return "attention";
  if (settings && !resolveProjectProviderInstanceEnabled(settings, null, provider.instanceId)) {
    return "disabled";
  }
  const state = getOnboardingProviderState(provider);
  if (state === "ready" && provider.compatibilityAdvisory?.status === "broken") return "attention";
  // An ACP agent that is not prepared reports the same fields as one still being checked.
  return state === "checking" && provider.driver === ACP_REGISTRY_DRIVER ? "attention" : state;
}

/** Claude Code, Codex, and Antigravity head the Welcome page in this order, whatever their state. */
const FIRST_CLASS_AGENT_DRIVERS = ["claudeAgent", "codex", "antigravity"] as const;
export type FirstClassAgentDriver = (typeof FIRST_CLASS_AGENT_DRIVERS)[number];
export const isFirstClassAgentDriver = (driver: string): driver is FirstClassAgentDriver =>
  (FIRST_CLASS_AGENT_DRIVERS as ReadonlyArray<string>).includes(driver);

const firstClassAgents = (allowed: ReadonlyArray<ServerProvider>) =>
  FIRST_CLASS_AGENT_DRIVERS.flatMap((driver) => {
    const pick =
      allowed.find((provider) => provider.instanceId === driver && provider.driver === driver) ??
      allowed.find((provider) => provider.driver === driver);
    return pick === undefined ? [] : [pick];
  });

const COPILOT_DRIVER = ProviderDriverKind.make("githubCopilot");

/** Welcome cannot install Copilot, so it guides Copilot's sign-in only once the CLI is there. */
export const welcomeGuidesSignIn = (provider: ServerProvider) =>
  provider.driver === COPILOT_DRIVER &&
  provider.installed &&
  provider.auth.status === "unauthenticated" &&
  provider.setup?.canAuthenticate === true;

/**
 * Whether the Welcome page guides this instance's setup. It guides the first-class rows and a
 * signed-out Copilot, so a second account of a first-class agent, such as `codex-work`, is set up
 * in Settings instead.
 */
export const welcomeGuidesInstance = (
  allowed: ReadonlyArray<ServerProvider>,
  instanceId: ProviderInstanceId,
) =>
  [...firstClassAgents(allowed), ...allowed.filter(welcomeGuidesSignIn)].some(
    (provider) => provider.instanceId === instanceId,
  );

/**
 * Splits allowed providers into first-class agents (each driver's default instance, else its
 * first), other agents already on the computer, and agents to add. Other groups sort by state,
 * then name. Agents still being checked go with the ones to add, so a slow check drops none.
 * `readyCount` leaves out the dev-only replay agent, which goes with the ones to add.
 */
export function groupWelcomeAgents(
  providers: ReadonlyArray<ServerProvider> | null | undefined,
  settings: ComputerSettings | null | undefined,
  nameOf: (provider: ServerProvider) => string,
  isAllowed: (provider: ServerProvider) => boolean,
) {
  const found: Array<{ readonly provider: ServerProvider; readonly state: FoundState }> = [];
  const available: ServerProvider[] = [];
  const allowed = (providers ?? []).filter(isAllowed);
  const firstClass = firstClassAgents(allowed);
  let checking = providers == null;
  let readyCount = 0;
  for (const provider of allowed) {
    const state = welcomeAgentState(provider, settings);
    const devReplay = provider.instanceId === DEV_REPLAY_INSTANCE_ID;
    if (state === "ready" && !devReplay) readyCount += 1;
    if (state === "checking") checking = true;
    if (firstClass.includes(provider)) continue;
    if (isFoundState(state) && !devReplay) found.push({ provider, state });
    else available.push(provider);
  }
  const byName = (a: ServerProvider, b: ServerProvider) => nameOf(a).localeCompare(nameOf(b));
  found.sort(
    (a, b) => FOUND_ORDER[a.state] - FOUND_ORDER[b.state] || byName(a.provider, b.provider),
  );
  available.sort(byName);
  return {
    checking,
    readyCount,
    firstClass,
    found: found.map((entry) => entry.provider),
    available,
  };
}

/** A CLI the server knows is too old or otherwise broken for Supaterm; Settings updates it. */
export function isBrokenVersion(provider: ServerProvider) {
  return provider.installed && provider.compatibilityAdvisory?.status === "broken";
}

export type WelcomeTarget =
  | { readonly _tag: "loading" }
  | { readonly _tag: "pair" }
  | { readonly _tag: "setup"; readonly environmentId: EnvironmentId };

/**
 * The computer /welcome sets up: the one in `#agents:<id>`, left by a ChatGPT sign-in or a pairing
 * on the page, once the catalog has it, else this computer. The relay companion has no computer of
 * its own, so without one it asks for a pairing link first.
 */
export function resolveWelcomeTarget(input: {
  readonly resumeEnvironmentId: EnvironmentId | undefined;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly knownEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly catalogReady: boolean;
}): WelcomeTarget {
  const { resumeEnvironmentId, primaryEnvironmentId } = input;
  if (!input.catalogReady && (resumeEnvironmentId !== undefined || primaryEnvironmentId === null)) {
    return { _tag: "loading" };
  }
  const resumed =
    resumeEnvironmentId !== undefined && input.knownEnvironmentIds.includes(resumeEnvironmentId)
      ? resumeEnvironmentId
      : null;
  const environmentId = resumed ?? primaryEnvironmentId;
  return environmentId === null ? { _tag: "pair" } : { _tag: "setup", environmentId };
}
