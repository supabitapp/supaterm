import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import type { ServerProvider } from "@supaterm/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { groupWelcomeAgents, resolveWelcomeTarget } from "./welcomePage.logic";

function provider(name: string, overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(name.toLowerCase()),
    driver: ProviderDriverKind.make(name.toLowerCase()),
    displayName: name,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-08-23T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

const nameOf = (entry: ServerProvider) => entry.displayName ?? entry.driver;
const names = (entries: ReadonlyArray<ServerProvider>) => entries.map(nameOf);
const allowAll = () => true;

describe("groupWelcomeAgents", () => {
  it("lists agents on the computer by state, then name, and everything else by name", () => {
    const groups = groupWelcomeAgents(
      [
        provider("Zeta", { auth: { status: "unauthenticated" }, status: "error" }),
        provider("Kiro"),
        provider("Pi", { enabled: false, status: "disabled" }),
        provider("Grok", { installed: false, status: "error", auth: { status: "unknown" } }),
        provider("Claude"),
        provider("Cursor", { installed: false, status: "warning", auth: { status: "unknown" } }),
        // Dev servers always have this one ready; it must not count as a set-up agent.
        { ...provider("Replay"), instanceId: ProviderInstanceId.make("devReplay") },
      ],
      undefined,
      nameOf,
      allowAll,
    );

    expect(names(groups.found)).toEqual(["Claude", "Kiro", "Zeta"]);
    // Cursor is still being checked; it stays listed instead of disappearing.
    expect(names(groups.available)).toEqual(["Cursor", "Grok", "Pi", "Replay"]);
    expect(groups.checking).toBe(true);
    expect(groups.readyCount).toBe(2);
  });

  it("puts Claude Code, Codex, and Antigravity first in that order, whatever their state", () => {
    const named = (name: string, driver: string, overrides: Partial<ServerProvider> = {}) =>
      provider(name, { driver: ProviderDriverKind.make(driver), ...overrides });
    const groups = groupWelcomeAgents(
      [
        named("Antigravity", "antigravity", { enabled: false, status: "disabled" }),
        // A second Codex account is listed like any other agent; the default instance leads.
        named("Codex_Work", "codex"),
        named("Codex", "codex", {
          instanceId: ProviderInstanceId.make("codex"),
          installed: false,
          status: "error",
          auth: { status: "unknown" },
        }),
        named("Claude", "claudeAgent", { instanceId: ProviderInstanceId.make("claudeAgent") }),
        provider("Pi"),
      ],
      undefined,
      nameOf,
      allowAll,
    );

    expect(names(groups.firstClass)).toEqual(["Claude", "Codex", "Antigravity"]);
    expect(names(groups.found)).toEqual(["Codex_Work", "Pi"]);
    expect(groups.readyCount).toBe(3);
  });
});

describe("resolveWelcomeTarget", () => {
  const primary = EnvironmentId.make("primary");
  const paired = EnvironmentId.make("paired");
  const target = (input: Partial<Parameters<typeof resolveWelcomeTarget>[0]>) =>
    resolveWelcomeTarget({
      resumeEnvironmentId: undefined,
      primaryEnvironmentId: null,
      knownEnvironmentIds: [],
      catalogReady: true,
      ...input,
    });

  it("asks the relay companion for a pairing link, then sets up the computer its link names", () => {
    expect(target({ catalogReady: false })).toEqual({ _tag: "loading" });
    expect(target({})).toEqual({ _tag: "pair" });
    // A reload keeps the link, so setup stays on the paired computer until it starts.
    expect(target({ resumeEnvironmentId: paired, knownEnvironmentIds: [paired] })).toEqual({
      _tag: "setup",
      environmentId: paired,
    });
    // This computer is known before the catalog loads, so its page does not wait.
    expect(target({ primaryEnvironmentId: primary, catalogReady: false })).toEqual({
      _tag: "setup",
      environmentId: primary,
    });
  });

  it("returns to the computer a link names only once the catalog has it", () => {
    const resumed = { resumeEnvironmentId: paired, primaryEnvironmentId: primary };
    expect(target({ ...resumed, catalogReady: false })).toEqual({ _tag: "loading" });
    expect(target({ ...resumed, knownEnvironmentIds: [primary, paired] })).toEqual({
      _tag: "setup",
      environmentId: paired,
    });
    expect(target({ ...resumed, knownEnvironmentIds: [primary] })).toEqual({
      _tag: "setup",
      environmentId: primary,
    });
  });
});
