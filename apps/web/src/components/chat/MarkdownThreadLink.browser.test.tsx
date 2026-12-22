import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@supaterm/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { Profiler } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { isMacPlatform } from "../../lib/utils";
import {
  serializeTableElementToCsv,
  serializeTableElementToHtml,
  serializeTableElementToMarkdown,
} from "@supaterm/shared/markdownClipboard";
import { formatThreadLink } from "@supaterm/shared/threadLinks";
import { linkedThreadSurface } from "../../linkedThreadSurface";
import { selectThreadRightPanelState, useRightPanelStore } from "../../rightPanelStore";
import { MarkdownThreadLink } from "./MarkdownThreadLink";

import "~/index.css";

const HERE = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("here"));
const panel = () => selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, HERE);

type TestCatalogEntry = { readonly target: { readonly label: string } };
type TestCatalogState = {
  readonly isReady: boolean;
  readonly entries: ReadonlyMap<EnvironmentId, TestCatalogEntry>;
};
type TestConnectionPhase = "connected" | "disconnected" | "reconnecting";
type TestPeerLink = { readonly environmentId: EnvironmentId; readonly label: string };

const makeCatalogEntries = (
  entries: ReadonlyArray<readonly [string, string]>,
): ReadonlyMap<EnvironmentId, TestCatalogEntry> =>
  new Map(entries.map(([id, label]) => [EnvironmentId.make(id), { target: { label } }]));

const makePhases = (
  entries: ReadonlyArray<readonly [string, TestConnectionPhase]>,
): ReadonlyMap<EnvironmentId, TestConnectionPhase> =>
  new Map(entries.map(([id, phase]) => [EnvironmentId.make(id), phase]));

const state = vi.hoisted(() => ({
  childTitles: new Map<string, string>(),
  shellOmitsThreads: false,
  metadataSupported: false,
  reply: null as unknown,
  remote: null as unknown,
  cached: null as unknown,
  linkedLinksAtom: null as Atom.Writable<
    AsyncResult.AsyncResult<{ readonly links: ReadonlyArray<TestPeerLink> }, never>
  > | null,
  catalogAtom: null as Atom.Writable<TestCatalogState> | null,
  phasesAtom: null as Atom.Writable<ReadonlyMap<EnvironmentId, TestConnectionPhase>> | null,
}));

vi.mock(import("../../state/threads"), async (original) => {
  const actual = await original();
  const { Atom: EffectAtom } = await import("effect/reactivity");
  const byEnvironment = new Map<string, Atom.Atom<unknown>>();
  return {
    ...actual,
    environmentThreadShells: {
      ...actual.environmentThreadShells,
      quietThreadShellAtom: (ref: { environmentId: string }) => {
        let atom = byEnvironment.get(ref.environmentId);
        if (atom === undefined) {
          atom = EffectAtom.make(() =>
            ref.environmentId === "remote"
              ? state.remote
              : ref.environmentId === "saved-vm"
                ? state.cached
                : null,
          );
          byEnvironment.set(ref.environmentId, atom);
        }
        return atom;
      },
    } as never,
  };
});
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  readThreadShell: ((ref: { environmentId: string } | null) =>
    ref?.environmentId === "remote"
      ? state.remote
      : ref?.environmentId === "saved-vm"
        ? state.cached
        : null) as never,
  // oxlint-disable-next-line typescript/no-useless-default-assignment -- mirrors the real useThreadRefs(enabled = true), which callers may call with no argument
  useThreadRefs: (enabled = true) =>
    enabled
      ? [{ environmentId: EnvironmentId.make("remote"), threadId: ThreadId.make("older-thread") }]
      : [],
  useProject: ((ref: { projectId: string } | null) =>
    ref?.projectId === "essay-project" ? { title: "Essays" } : null) as never,
  useSubagentChildTitles: ((ref: unknown) =>
    ref === null ? new Map() : state.childTitles) as never,
  useShellOmitsThreads: (() => state.shellOmitsThreads) as never,
  useThreadLinkMetadataSupported: (() => state.metadataSupported) as never,
}));
vi.mock(import("../../connection/catalog"), async (importOriginal) => {
  const { Atom: EffectAtom } = await import("effect/reactivity");
  const actual = await importOriginal();
  const catalogAtom = EffectAtom.make<TestCatalogState>({ isReady: true, entries: new Map() }).pipe(
    EffectAtom.keepAlive,
  );
  state.catalogAtom = catalogAtom;
  return {
    ...actual,
    environmentCatalog: {
      ...actual.environmentCatalog,
      catalogValueAtom: catalogAtom as never,
    },
  };
});
vi.mock(import("../../state/presentation"), async (importOriginal) => {
  const { Atom: EffectAtom } = await import("effect/reactivity");
  const actual = await importOriginal();
  const phasesAtom = EffectAtom.make<ReadonlyMap<EnvironmentId, TestConnectionPhase>>(
    new Map(),
  ).pipe(EffectAtom.keepAlive);
  state.phasesAtom = phasesAtom;
  const connectionPhaseAtom = EffectAtom.family((environmentId: EnvironmentId) =>
    EffectAtom.make((get) => {
      const catalog = get(state.catalogAtom!);
      if (!catalog.entries.has(environmentId)) return undefined;
      return get(phasesAtom).get(environmentId);
    }),
  );
  const serverConfigsAtom = EffectAtom.make(
    new Map([
      [
        EnvironmentId.make("environment"),
        {
          environment: { capabilities: { peerLinks: true, linkThreadStream: true } },
          settings: { linkedEnvironmentsEnabled: true },
        },
      ],
    ]),
  );
  return {
    ...actual,
    environmentPresentations: {
      ...actual.environmentPresentations,
      connectionPhaseAtom: connectionPhaseAtom as never,
      serverConfigsAtom: serverConfigsAtom as never,
    },
  };
});
vi.mock(import("@supaterm/client-runtime/state/peerLinks"), async (importOriginal) => {
  const { AsyncResult: EffectAsyncResult, Atom: EffectAtom } = await import("effect/reactivity");
  const actual = await importOriginal();
  const linkedLinksAtom = EffectAtom.make<
    AsyncResult.AsyncResult<{ readonly links: ReadonlyArray<TestPeerLink> }, never>
  >(EffectAsyncResult.success({ links: [] })).pipe(EffectAtom.keepAlive);
  state.linkedLinksAtom = linkedLinksAtom;
  return {
    ...actual,
    createPeerLinkEnvironmentAtoms: ((
      runtime: Parameters<typeof actual.createPeerLinkEnvironmentAtoms>[0],
    ) => ({
      ...actual.createPeerLinkEnvironmentAtoms(runtime),
      list: () => linkedLinksAtom,
      names: () => linkedLinksAtom,
      refreshNamesLacking: () => undefined,
    })) as never,
  };
});
vi.mock(import("../../state/environments"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    // The click rule reads the client setting, whose module asks for these.
    useEnvironments: (() => []) as never,
    usePrimaryEnvironment: (() => null) as never,
  };
});
vi.mock(import("../ProjectFavicon"), () => ({
  ProjectFavicon: () => (
    <span role="img" aria-label="Essays project icon">
      P
    </span>
  ),
}));
vi.mock(import("../ThreadChipHoverCard"), () => ({ ThreadChipHoverCard: () => <span /> }));
vi.mock(import("../../state/orchestration"), () => ({
  orchestrationEnvironment: { threadLinkMetadata: () => state.reply } as never,
}));

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const PARENT_ID = ThreadId.make("parent");
const CHILD_ID = ThreadId.make("thread:delegated-task:command%3Amcp%3Areview");

function setup(input: {
  childTitles: Record<string, string>;
  shellOmitsThreads: boolean;
  metadataSupported: boolean;
}) {
  const reply = Atom.make<
    AsyncResult.AsyncResult<Record<string, { title: string; projectId: ProjectId | null }>, string>
  >(AsyncResult.initial());
  const registry = AtomRegistry.make();
  state.childTitles = new Map(Object.entries(input.childTitles));
  state.shellOmitsThreads = input.shellOmitsThreads;
  state.metadataSupported = input.metadataSupported;
  state.reply = reply;
  state.cached = null;
  registry.set(state.linkedLinksAtom!, AsyncResult.success({ links: [] }));
  registry.set(state.catalogAtom!, {
    isReady: true,
    entries: makeCatalogEntries([
      ["environment", "Here"],
      ["remote", "Remote"],
      ["saved-vm", "Saved VM"],
    ]),
  });
  registry.set(
    state.phasesAtom!,
    makePhases([
      ["environment", "connected"],
      ["remote", "connected"],
      ["saved-vm", "disconnected"],
    ]),
  );
  useRightPanelStore.setState({ byThreadKey: {} });
  state.remote = {
    environmentId: EnvironmentId.make("remote"),
    id: ThreadId.make("older-thread"),
    title: "Remote thread",
    projectId: ProjectId.make("essay-project"),
    lineage: {
      rootThreadId: ThreadId.make("older-thread"),
      parentThreadId: null,
      relationshipToParent: null,
    },
  };
  return { reply, registry };
}

describe("MarkdownThreadLink on servers without thread link lookups", () => {
  it.each([
    {
      name: "an idle subagent the shell omits takes its title from the open thread",
      childTitles: { [CHILD_ID]: "Correctness review" },
      shellOmitsThreads: true,
      chip: "Thread, Correctness review",
    },
    {
      name: "an unknown thread stays openable when the shell can omit it",
      childTitles: {},
      shellOmitsThreads: true,
      chip: "Thread, Thread",
    },
    {
      name: "an unknown thread is unavailable when the shell holds every thread",
      childTitles: {},
      shellOmitsThreads: false,
      chip: "Unavailable context, Thread no longer available",
    },
  ])("$name", async ({ childTitles, shellOmitsThreads, chip }) => {
    setup({ childTitles, shellOmitsThreads, metadataSupported: false });
    await using _screen = await render(
      <MarkdownThreadLink
        environmentId={ENVIRONMENT_ID}
        threadRef={{ environmentId: ENVIRONMENT_ID, threadId: PARENT_ID }}
        link={{ environmentId: ENVIRONMENT_ID, threadId: CHILD_ID }}
        label={null}
      />,
    );
    await expect.element(page.getByLabelText(chip)).toBeVisible();
  });
});

it.each([{ legacy: false, encoded: false }])(
  "resolves an unloaded thread with its icon and the correct destination, %j",
  async ({ legacy, encoded }) => {
    const { reply, registry } = setup({
      childTitles: {},
      shellOmitsThreads: true,
      metadataSupported: true,
    });
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    const environmentId = EnvironmentId.make("environment");
    const threadId = ThreadId.make(encoded ? "older%2Dthread" : "older-thread");
    await using screen = await render(
      <RegistryContext value={registry}>
        <MarkdownThreadLink
          environmentId={environmentId}
          threadRef={null}
          link={{ environmentId: legacy ? null : environmentId, threadId }}
          label={null}
        />
      </RegistryContext>,
    );
    await expect
      .element(screen.getByRole("link", { name: "Thread, Thread", exact: true }))
      .toBeVisible();
    await act(() => registry.set(reply, AsyncResult.failure(Cause.fail("offline"))));
    await expect
      .element(screen.getByRole("link", { name: "Thread, Thread", exact: true }))
      .toBeVisible();
    await act(() =>
      registry.set(
        reply,
        AsyncResult.success({
          [threadId]: { title: "Older essay", projectId: ProjectId.make("essay-project") },
          ...(encoded
            ? {
                "older-thread": {
                  title: "Decoded essay",
                  projectId: ProjectId.make("essay-project"),
                },
              }
            : {}),
        }),
      ),
    );
    const link = screen.getByRole("link", { name: "Thread, Older essay" });
    await expect.element(link).toBeVisible();
    await expect.element(screen.getByRole("img", { name: "Essays project icon" })).toBeVisible();
    await link.click();
    await vi.waitFor(() =>
      expect(screen.router?.state.location.pathname).toBe(
        `/environment/${encodeURIComponent(threadId)}`,
      ),
    );
    if (encoded) {
      await act(() =>
        registry.set(
          reply,
          AsyncResult.success({
            "older-thread": { title: "Decoded essay", projectId: ProjectId.make("essay-project") },
          }),
        ),
      );
      const decoded = screen.getByRole("link", { name: "Thread, Decoded essay" });
      await expect.element(decoded).toBeVisible();
      await decoded.click();
      await vi.waitFor(() =>
        expect(screen.router?.state.location.pathname).toBe("/environment/older-thread"),
      );
    }
    await act(() => registry.set(reply, AsyncResult.success({})));
    if (legacy) {
      const remote = screen.getByRole("link", { name: "Thread, Remote thread" });
      await expect.element(remote).toBeVisible();
      await remote.click();
      await vi.waitFor(() =>
        expect(screen.router?.state.location.pathname).toBe("/remote/older-thread"),
      );
    } else {
      await expect
        .element(screen.getByText("Thread no longer available", { exact: true }))
        .toBeVisible();
    }
  },
);

const NO_LOOKUPS = { childTitles: {}, shellOmitsThreads: false, metadataSupported: false };

it.for([{ name: "a machine only this environment links to", linkedId: "linked-vm" }])(
  "opens a thread on $name as a read through the link",
  async ({ linkedId }) => {
    const { registry } = setup(NO_LOOKUPS);
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    registry.set(
      state.linkedLinksAtom!,
      AsyncResult.success({
        links: [{ environmentId: EnvironmentId.make(linkedId), label: "fs-17" }],
      }),
    );
    const environmentId = EnvironmentId.make("environment");
    const link = { environmentId: EnvironmentId.make(linkedId), threadId: ThreadId.make("there") };
    await using screen = await render(
      <RegistryContext value={registry}>
        <table>
          <thead>
            <tr>
              <th>Thread</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <MarkdownThreadLink
                  environmentId={environmentId}
                  threadRef={HERE}
                  link={link}
                  label={null}
                />
              </td>
            </tr>
          </tbody>
        </table>
      </RegistryContext>,
    );
    const chip = screen.getByRole("button", { name: "Thread, Thread on fs-17" });
    const table = screen.getByRole("table").element();
    expect(serializeTableElementToCsv(table)).toBe("Thread\nThread on fs-17");
    expect(serializeTableElementToMarkdown(table)).toBe(
      `| Thread |\n| --- |\n| ${formatThreadLink(link, "Thread on fs-17")} |`,
    );
    expect(serializeTableElementToHtml(table)).toContain(">Thread on fs-17</td>");
    await chip.click();
    const surface = linkedThreadSurface({
      viaEnvironmentId: environmentId,
      ...link,
      label: "fs-17",
      title: null,
    });
    expect(panel()).toMatchObject({
      isOpen: true,
      activeSurfaceId: surface.id,
      surfaces: [surface],
    });
    await chip.click();
    expect(panel().surfaces).toHaveLength(1);
    expect(screen.router?.state.location.pathname).toBe("/");
    // The modifier reads it on the main screen instead, through the same environment.
    await chip.click({ modifiers: [isMacPlatform(navigator.platform) ? "Meta" : "Control"] });
    await vi.waitFor(() =>
      expect(screen.router?.state.location.pathname).toBe(`/linked/environment/${linkedId}/there`),
    );
    expect(panel().surfaces).toHaveLength(1);
  },
);

it("skips re-renders on unrelated environment changes while tracking its target environment", async () => {
  const { registry } = setup(NO_LOOKUPS);
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  registry.set(
    state.linkedLinksAtom!,
    AsyncResult.success({
      links: [{ environmentId: EnvironmentId.make("saved-vm"), label: "Saved VM (remote)" }],
    }),
  );
  state.cached = {
    environmentId: EnvironmentId.make("saved-vm"),
    id: ThreadId.make("there"),
    title: "Saved thread",
    projectId: ProjectId.make("essay-project"),
    lineage: {
      rootThreadId: ThreadId.make("there"),
      parentThreadId: null,
      relationshipToParent: null,
    },
  };
  let renders = 0;
  const environmentId = EnvironmentId.make("environment");
  const link = {
    environmentId: EnvironmentId.make("saved-vm"),
    threadId: ThreadId.make("there"),
  };
  await using screen = await render(
    <RegistryContext value={registry}>
      <Profiler
        id="markdown-thread-link"
        onRender={() => {
          renders += 1;
        }}
      >
        <MarkdownThreadLink
          environmentId={environmentId}
          threadRef={HERE}
          link={link}
          label={null}
        />
      </Profiler>
    </RegistryContext>,
  );

  // Saved but disconnected, with a peer link: starts as a read-only linked button.
  await expect.element(screen.getByRole("button", { name: "Thread, Saved thread" })).toBeVisible();
  renders = 0;

  // An unrelated environment is added, then connects.
  await act(() => {
    registry.set(state.catalogAtom!, {
      isReady: true,
      entries: makeCatalogEntries([
        ["environment", "Here"],
        ["remote", "Remote"],
        ["saved-vm", "Saved VM"],
        ["other-env", "Other"],
      ]),
    });
  });
  await act(() => {
    registry.set(
      state.phasesAtom!,
      makePhases([
        ["environment", "connected"],
        ["remote", "connected"],
        ["saved-vm", "disconnected"],
        ["other-env", "connected"],
      ]),
    );
  });
  // Target environment transitions between two non-connected phases: still disconnected.
  await act(() => {
    registry.set(
      state.phasesAtom!,
      makePhases([
        ["environment", "connected"],
        ["remote", "connected"],
        ["saved-vm", "reconnecting"],
      ]),
    );
  });
  expect(renders).toBe(0);

  // Target environment connects: switches from linked read button to direct thread link.
  await act(() => {
    registry.set(
      state.phasesAtom!,
      makePhases([
        ["environment", "connected"],
        ["remote", "connected"],
        ["saved-vm", "connected"],
      ]),
    );
  });
  await expect.element(screen.getByRole("link", { name: "Thread, Saved thread" })).toBeVisible();
  expect(renders).toBeGreaterThan(0);
});
