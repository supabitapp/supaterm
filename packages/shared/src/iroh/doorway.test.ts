import { describe, expect, it } from "vite-plus/test";
import type { RelayVia } from "../relay/loopbackPool.ts";
import type { TunnelVia } from "../relay/tunnel.ts";
import { openPreferredDoorway } from "./doorway.ts";

function harness(initial: { readonly irohAnswers: boolean; readonly irohOpens?: boolean }) {
  const host = {
    irohAnswers: initial.irohAnswers,
    irohOpens: initial.irohOpens ?? true,
    helperAlive: true,
    legacyCloses: undefined as (() => Promise<void>) | undefined,
  };
  const opened: Array<string> = [];
  const closed: Array<string> = [];
  const checked: Array<string> = [];
  const shown: Array<RelayVia | undefined> = [];
  const reporters = new Map<string, (via: TunnelVia | undefined) => void>();
  const opener =
    (transport: "iroh" | "legacy") => async (report: (via: TunnelVia | undefined) => void) => {
      if (transport === "iroh" && !host.irohOpens) throw new Error("no helper");
      const origin = `${transport}-${opened.filter((name) => name.startsWith(transport)).length + 1}`;
      opened.push(origin);
      reporters.set(origin, report);
      return {
        origin,
        ...(transport === "iroh" ? { alive: () => host.helperAlive } : {}),
        close: async () => {
          closed.push(origin);
          if (transport === "legacy") await host.legacyCloses?.();
        },
      };
    };
  const open = () =>
    openPreferredDoorway({
      iroh: opener("iroh"),
      legacy: opener("legacy"),
      answers: async (origin) => {
        checked.push(origin);
        return host.irohAnswers;
      },
      report: (path) => shown.push(path?.via),
    });
  return { host, opened, closed, checked, shown, reporters, open };
}

describe("openPreferredDoorway", () => {
  it.each([
    {
      name: "keeps the new transport while the host still answers on it",
      opensWith: true,
      later: { irohAnswers: true },
      expected: { origin: "iroh-1", opened: ["iroh-1"], closed: [] },
    },
    {
      name: "falls back once the new transport stops answering",
      opensWith: true,
      later: { irohAnswers: false },
      expected: { origin: "legacy-1", opened: ["iroh-1", "legacy-1"], closed: ["iroh-1"] },
    },
    {
      name: "returns to the new transport once the host answers on it again",
      opensWith: false,
      later: { irohAnswers: true },
      expected: {
        origin: "iroh-2",
        opened: ["iroh-1", "legacy-1", "iroh-2"],
        closed: ["iroh-1", "legacy-1"],
      },
    },
    {
      name: "keeps a legacy doorway open while the new transport stays silent",
      opensWith: false,
      later: { irohAnswers: false },
      expected: {
        origin: "legacy-1",
        opened: ["iroh-1", "legacy-1", "iroh-2"],
        closed: ["iroh-1", "iroh-2"],
      },
    },
    {
      name: "keeps a legacy doorway open when the new one cannot be opened at all",
      opensWith: false,
      later: { irohAnswers: true, irohOpens: false },
      expected: { origin: "legacy-1", opened: ["iroh-1", "legacy-1"], closed: ["iroh-1"] },
    },
  ])("before a later connection, $name", async ({ opensWith, later, expected }) => {
    const { host, opened, closed, open } = harness({ irohAnswers: opensWith });
    const doorway = await open();
    await doorway.refresh();
    Object.assign(host, later);
    await doorway.refresh();
    expect({ origin: doorway.origin, opened, closed }).toEqual(expected);
  });

  it.each([
    {
      name: "moves a legacy doorway, and the connection that follows takes it unchecked",
      opensWith: false,
      later: { irohAnswers: true },
      expected: {
        origin: "iroh-2",
        opened: ["iroh-1", "legacy-1", "iroh-2"],
        closed: ["iroh-1", "legacy-1"],
        checked: ["iroh-1", "iroh-2"],
      },
    },
    {
      name: "keeps a legacy doorway open while the new transport stays silent, and the next connection asks again",
      opensWith: false,
      later: { irohAnswers: false },
      expected: {
        origin: "legacy-1",
        opened: ["iroh-1", "legacy-1", "iroh-2", "iroh-3"],
        closed: ["iroh-1", "iroh-2", "iroh-3"],
        checked: ["iroh-1", "iroh-2", "iroh-3"],
      },
    },
  ])(
    "once the host says it answers on the new transport, $name",
    async ({ opensWith, later, expected }) => {
      const { host, opened, closed, checked, open } = harness({ irohAnswers: opensWith });
      const doorway = await open();
      await doorway.refresh();
      Object.assign(host, later);
      await doorway.upgrade();
      expect(doorway.origin).toBe(expected.origin);
      await doorway.refresh();
      expect({ origin: doorway.origin, opened, closed, checked }).toEqual(expected);
    },
  );

  it.each([
    {
      name: "a doorway on the new transport",
      opensWith: true,
      connected: true,
      expected: { origin: "iroh-1", opened: ["iroh-1"], checked: ["iroh-1"] },
    },
    {
      name: "a doorway whose choice no connection has used yet",
      opensWith: false,
      connected: false,
      expected: { origin: "legacy-1", opened: ["iroh-1", "legacy-1"], checked: ["iroh-1"] },
    },
  ])(
    "once the host says it answers on the new transport, leaves $name alone",
    async ({ opensWith, connected, expected }) => {
      const { host, opened, checked, open } = harness({ irohAnswers: opensWith });
      const doorway = await open();
      if (connected) await doorway.refresh();
      host.irohAnswers = !opensWith;
      await doorway.upgrade();
      expect({ origin: doorway.origin, opened, checked }).toEqual(expected);
    },
  );

  it("is on the new transport before its legacy side has finished closing", async () => {
    const { host, open } = harness({ irohAnswers: false });
    const doorway = await open();
    await doorway.refresh();
    const closing = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    host.legacyCloses = () => {
      closing.resolve();
      return closed.promise;
    };
    host.irohAnswers = true;
    const upgrading = doorway.upgrade();
    await closing.promise;
    expect([doorway.transport(), doorway.origin]).toEqual(["iroh", "iroh-2"]);
    closed.resolve();
    await upgrading;
  });

  it("opens the new transport again, unchecked corpse aside, once its helper has died", async () => {
    const { host, opened, closed, checked, open } = harness({ irohAnswers: true });
    const doorway = await open();
    await doorway.refresh();
    host.helperAlive = false;
    await doorway.refresh();
    expect({ origin: doorway.origin, opened, closed, checked }).toEqual({
      origin: "iroh-2",
      opened: ["iroh-1", "iroh-2"],
      closed: ["iroh-1"],
      checked: ["iroh-1", "iroh-2"],
    });
  });

  it("opens again for its first connection when the helper died before it was used", async () => {
    const { host, opened, open } = harness({ irohAnswers: true });
    const doorway = await open();
    expect([doorway.alive(), doorway.transport()]).toEqual([true, "iroh"]);
    host.helperAlive = false;
    expect(doorway.alive()).toBe(false);
    await doorway.refresh();
    expect({ origin: doorway.origin, opened }).toEqual({
      origin: "iroh-2",
      opened: ["iroh-1", "iroh-2"],
    });
  });

  it("serves the connection it was opened for with the choice it just made", async () => {
    const { host, opened, checked, open } = harness({ irohAnswers: false });
    const doorway = await open();
    host.irohAnswers = true;
    await doorway.refresh();
    expect({ origin: doorway.origin, opened, checked }).toEqual({
      origin: "legacy-1",
      opened: ["iroh-1", "legacy-1"],
      checked: ["iroh-1"],
    });
  });

  it("shows only the transport of the doorway in use", async () => {
    const { host, shown, reporters, open } = harness({ irohAnswers: false });
    const doorway = await open();
    await doorway.refresh();
    reporters.get("legacy-1")!("relay");
    host.irohAnswers = true;
    const refreshing = doorway.refresh();
    reporters.get("iroh-1")!("direct");
    await refreshing;
    reporters.get("legacy-1")!("direct");
    reporters.get("iroh-2")!("direct");
    expect(shown).toEqual([undefined, "relay", undefined, "iroh-direct"]);
  });

  it("chooses once for connections that start together, and closes what it chose", async () => {
    const { checked, closed, open } = harness({ irohAnswers: true });
    const doorway = await open();
    await doorway.refresh();
    await Promise.all([doorway.refresh(), doorway.refresh()]);
    expect(checked).toEqual(["iroh-1", "iroh-1"]);
    await doorway.close();
    expect(closed).toEqual(["iroh-1"]);
    await expect(doorway.refresh()).rejects.toThrow();
  });
});
