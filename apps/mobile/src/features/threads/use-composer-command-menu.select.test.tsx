import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  draftSelection: vi.fn((): { start: number; end: number } | null => ({ start: 4, end: 4 })),
}));
vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));
vi.mock("../../state/queries", () => ({
  useComposerPathSearch: () => ({ entries: [], isPending: false }),
  useComposerPullRequestSearch: () => ({ entries: [], isPending: false, error: null }),
  useThreadSearch: () => undefined,
}));
vi.mock("../../state/use-composer-drafts", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    composerContextImportsAtom: Atom.make({}).pipe(Atom.keepAlive),
    setComposerContextImporting: vi.fn(),
    getComposerDraftSnapshot: vi.fn(),
    setComposerDraftContext: vi.fn(),
    useComposerDraftSelection: () => mocks.draftSelection(),
  };
});
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "context-id" }));
vi.mock("../../state/projects", () => ({ projectEnvironment: { readFile: vi.fn() } }));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    providersValueAtom: vi.fn(),
    refreshProviders: { label: "refresh-providers", run: () => Effect.succeed({ providers: [] }) },
  },
}));
vi.mock("../../state/preferences", async () => {
  const { Atom } = await import("effect/reactivity");
  return { showSkillsInSlashMenuAtom: Atom.make(true) };
});

import { useComposerCommandMenu } from "./use-composer-command-menu";
import { EnvironmentId } from "@supaterm/contracts";
import * as Effect from "effect/Effect";
import { Atom } from "effect/reactivity";
import { projectEnvironment } from "../../state/projects";
import {
  getComposerDraftSnapshot,
  composerContextImportsAtom,
  setComposerContextImporting,
} from "../../state/use-composer-drafts";
import { appAtomRegistry } from "../../state/atom-registry";
import { serverEnvironment } from "../../state/server";

it.each([":", "$", ":range", ":timeout"])(
  "%s selects a skill without replacing a later selection",
  async (variant) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.draftSelection.mockReturnValue(null);
    const prefix = variant === "$" ? "$" : ":";
    const draftMessage = `Please check ${prefix}verify`;
    const importFinished = Promise.withResolvers<void>();
    appAtomRegistry.set(composerContextImportsAtom, {});
    vi.mocked(setComposerContextImporting).mockImplementation((key, pending) => {
      appAtomRegistry.set(composerContextImportsAtom, pending ? { [key]: true } : {});
      if (!pending) importFinished.resolve();
    });
    vi.mocked(serverEnvironment.providersValueAtom).mockReturnValue(Atom.make(null));
    vi.mocked(getComposerDraftSnapshot).mockReturnValue({ text: draftMessage, attachments: [] });
    const file = Promise.withResolvers<void>();
    vi.mocked(projectEnvironment.readFile).mockReturnValue(
      Atom.make(
        Effect.promise(() => file.promise).pipe(
          Effect.as({
            relativePath: "/skills/verify/SKILL.md",
            contents: "---\nname: verify\n---\nRun checks.",
            truncated: false,
            byteLength: 43,
          }),
        ),
      ),
    );
    const onChangeDraftMessage = vi.fn();
    let menu: ReturnType<typeof useComposerCommandMenu> | undefined;
    function Probe() {
      menu = useComposerCommandMenu({
        draftMessage,
        ownerKey: "draft",
        environmentId: EnvironmentId.make("env"),
        projectCwd: "/project",
        hasThread: true,
        hasCompactableConversation: false,
        selectedProviderStatus: {
          instanceId: "codex",
          driver: "codex",
          slashCommands: [],
          skills: [{ name: "verify", path: "/skills/verify/SKILL.md", enabled: true }],
        } as unknown as NonNullable<
          Parameters<typeof useComposerCommandMenu>[0]["selectedProviderStatus"]
        >,
        onChangeDraftMessage,
        onOpenModelPicker: vi.fn(),
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Probe />));
    const skill = menu?.items.find((item) => item.id === "skill:verify");
    if (!skill) throw new Error("Expected verify in the skill picker");
    if (variant === ":timeout") vi.useFakeTimers();
    await act(async () => menu?.onSelect(skill));
    expect(appAtomRegistry.get(composerContextImportsAtom).draft === true).toBe(prefix === ":");
    if (variant === ":range") {
      await act(async () => menu?.onSelectionChange({ start: 0, end: draftMessage.length }));
    }
    if (variant === ":timeout") {
      try {
        await act(async () => vi.advanceTimersByTimeAsync(15_000));
      } finally {
        vi.useRealTimers();
      }
      expect(appAtomRegistry.get(composerContextImportsAtom).draft).not.toBe(true);
    } else {
      await act(async () => {
        file.resolve();
        if (prefix === ":") await importFinished.promise;
      });
      expect(appAtomRegistry.get(composerContextImportsAtom).draft).not.toBe(true);
    }
    if (variant === ":range" || variant === ":timeout")
      expect(onChangeDraftMessage).not.toHaveBeenCalled();
    else {
      expect(onChangeDraftMessage).toHaveBeenCalledWith(
        prefix === ":" ? "Please check Run checks.\n" : "Please check $verify ",
      );
    }
    act(() => root.unmount());
  },
);

it("follows the selected command across edits only while it remains eligible", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mocks.draftSelection.mockReturnValue({ start: 4, end: 4 });
  const onChangeDraftMessage = vi.fn();
  const onOpenModelPicker = vi.fn();
  const onFreshSession = vi.fn();
  let menu: ReturnType<typeof useComposerCommandMenu> | undefined;
  function Probe() {
    const current = useComposerCommandMenu({
      draftMessage: "/mod fix this",
      ownerKey: "draft",
      environmentId: null,
      projectCwd: null,
      selectedProviderStatus: null,
      hasThread: true,
      hasCompactableConversation: false,
      onChangeDraftMessage,
      onOpenModelPicker,
      onFreshSession,
    });
    useLayoutEffect(() => {
      menu = current;
    });
    return null;
  }

  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
  const model = menu?.items.find((item) => item.id === "cmd:model");
  if (!menu || !model) throw new Error("Expected /model in the slash menu");
  const { onSelect } = menu;
  await act(async () => onSelect(model));

  expect(onOpenModelPicker).toHaveBeenCalledOnce();
  expect(onChangeDraftMessage).toHaveBeenCalledWith(" fix this");
  act(() => root.unmount());
});
