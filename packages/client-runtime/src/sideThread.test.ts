import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { scopeThreadRef } from "./environment/scoped.ts";
import {
  resolveSideThreadOpenTarget,
  sideThreadKindOf,
  sideThreadOpenIntentOf,
  sideThreadPairOf,
} from "./sideThread.ts";

const parentThreadId = ThreadId.make("parent");
const lineage = (
  overrides: Partial<{
    parentThreadId: ThreadId | null;
    relationshipToParent: "fork" | "subagent" | null;
    sideChat: boolean;
  }>,
) => ({
  lineage: {
    rootThreadId: parentThreadId,
    parentThreadId,
    relationshipToParent: null,
    forkedFrom: null,
    ...overrides,
  },
});

describe("sideThreadKindOf and sideThreadPairOf", () => {
  const environmentId = EnvironmentId.make("environment");
  const childRef = scopeThreadRef(environmentId, ThreadId.make("child"));

  it.each([
    ["a side chat", lineage({ relationshipToParent: "fork", sideChat: true }), "side-chat", true],
    ["an app subagent", { ...lineage({ relationshipToParent: "subagent" }) }, "subagent", true],
    [
      "a provider's own subagent",
      { ...lineage({ relationshipToParent: "subagent" }), creationSource: "provider" as const },
      "provider-subagent",
      true,
    ],
    ["a fork", lineage({ relationshipToParent: "fork" }), null, false],
  ])(
    "classifies %s and pairs only side threads with their parent",
    (_name, thread, kind, paired) => {
      const typed = thread as Parameters<typeof sideThreadKindOf>[0];
      expect(sideThreadKindOf(typed)).toBe(kind);
      expect(sideThreadPairOf(childRef, typed)).toEqual(
        paired ? { parentRef: scopeThreadRef(environmentId, parentThreadId), childRef } : null,
      );
      // A loaded shell decides over the parent that recorded the thread.
      expect(sideThreadPairOf(childRef, typed, ThreadId.make("recorder"))).toEqual(
        paired ? { parentRef: scopeThreadRef(environmentId, parentThreadId), childRef } : null,
      );
    },
  );

  it("pairs a subagent the shell left out with the parent that recorded it", () => {
    const recorder = ThreadId.make("recorder");
    expect(sideThreadPairOf(childRef, null, recorder)).toEqual({
      parentRef: scopeThreadRef(environmentId, recorder),
      childRef,
    });
    expect(sideThreadPairOf(childRef, null)).toBeNull();
  });
});

describe("resolveSideThreadOpenTarget", () => {
  it.each([
    // preference, intent, panelAvailable, target
    ["panel", "primary", true, "panel"],
    ["panel", "alternate", true, "main"],
    // The context menu names a place, whatever the preference.
    ["panel", "main", true, "main"],
    // With no panel to open in, every way of asking lands on the main view.
    ["panel", "primary", false, "main"],
  ] as const)(
    "prefers %s, asked %s, panel %s: opens in %s",
    (preference, intent, panelAvailable, target) => {
      expect(resolveSideThreadOpenTarget({ preference, intent, panelAvailable })).toBe(target);
    },
  );
});

describe("sideThreadOpenIntentOf", () => {
  const plain = { metaKey: false, ctrlKey: false, button: 0 };

  it("takes the platform's modifier and the middle button as the other place", () => {
    expect(sideThreadOpenIntentOf(plain, true)).toBe("primary");
    expect(sideThreadOpenIntentOf({ ...plain, metaKey: true }, true)).toBe("alternate");
    expect(sideThreadOpenIntentOf({ ...plain, ctrlKey: true }, false)).toBe("alternate");
    expect(sideThreadOpenIntentOf({ ...plain, button: 1 }, false)).toBe("alternate");
    // A key press has no button.
    expect(sideThreadOpenIntentOf({ metaKey: true, ctrlKey: false }, true)).toBe("alternate");
  });
});
