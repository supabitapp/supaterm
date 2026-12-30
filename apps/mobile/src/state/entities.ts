import { useAtomValue } from "@effect/atom-react";

import { appAtomRegistry } from "./atom-registry";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedProjectRef, ScopedThreadRef } from "@supaterm/contracts/environment";
import { allowsPreviewTunnel } from "@supaterm/contracts/managedPolicy";
import type { ServerConfig } from "@supaterm/contracts/server";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { quietThreadShellList } from "@supaterm/client-runtime/state/threads";
import {
  guessThreadLinkRef,
  threadLinkCandidates,
  type ThreadLink,
} from "@supaterm/shared/threadLinks";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { orchestrationEnvironment } from "./orchestration";
import { environmentProjects } from "./projects";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { environmentThreadShells } from "./threads";

const EMPTY_PROJECT_ATOM = Atom.make<EnvironmentProject | null>(null).pipe(
  Atom.withLabel("mobile-project:empty"),
);
const EMPTY_THREAD_SHELLS_ATOM = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]).pipe(
  Atom.withLabel("mobile-thread-shells:empty"),
);
const EMPTY_THREAD_SHELL_ATOM = Atom.make<EnvironmentThreadShell | null>(null).pipe(
  Atom.withLabel("mobile-thread-shell:empty"),
);
const EMPTY_SERVER_CONFIG_ATOM = Atom.make<ServerConfig | null>(null).pipe(
  Atom.withLabel("mobile-server-config:empty"),
);

export function waitForProject(
  ref: ScopedProjectRef,
  timeoutMs = 10_000,
): Promise<EnvironmentProject | null> {
  const atom = environmentProjects.projectAtom(ref);
  const current = appAtomRegistry.get(atom);
  if (current !== null) return Promise.resolve(current);
  return new Promise((resolve) => {
    let unsubscribe: (() => void) | null = null;
    const timeout = setTimeout(() => {
      unsubscribe?.();
      resolve(null);
    }, timeoutMs);
    const finish = (project: EnvironmentProject | null) => {
      if (project === null) return;
      clearTimeout(timeout);
      unsubscribe?.();
      resolve(project);
    };
    unsubscribe = appAtomRegistry.subscribe(atom, finish);
    finish(appAtomRegistry.get(atom));
  });
}

export function useProjects(): ReadonlyArray<EnvironmentProject> {
  return useAtomValue(environmentProjects.projectsAtom);
}

/** Thread shells minus those the tag filter hides, for lists that show threads to the user. */
export function useVisibleThreadShells(enabled = true): ReadonlyArray<EnvironmentThreadShell> {
  return useAtomValue(
    enabled ? environmentThreadShells.visibleThreadShellsAtom : EMPTY_THREAD_SHELLS_ATOM,
  );
}

// Only the scheduled task destination screen reads this, so it reseeds from live rows on each open.
const destinationThreadShellsAtom = quietThreadShellList(environmentThreadShells.threadShellsAtom);

/** Visible thread shells held through streaming ticks and recorded opens. */
export function useDestinationThreadShells(): ReadonlyArray<EnvironmentThreadShell> {
  return useAtomValue(destinationThreadShellsAtom);
}

// Only the command palette reads this, and it mounts only while open, so it reseeds from live
// rows on each open. It ranks Recent Threads by recorded opens, so it follows them.
const paletteThreadShellsAtom = quietThreadShellList(
  environmentThreadShells.visibleThreadShellsAtom,
  { followOpens: true },
);

/** Visible thread shells held through streaming ticks while mounted. */
export function usePaletteThreadShells(): ReadonlyArray<EnvironmentThreadShell> {
  return useAtomValue(paletteThreadShellsAtom);
}

export function readThreadShell(ref: ScopedThreadRef): EnvironmentThreadShell | null {
  return appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
}

export function useNavigationThreadShells(): ReadonlyArray<EnvironmentThreadShell> {
  return useAtomValue(environmentThreadShells.navigationThreadShellsAtom);
}

export function useProject(ref: ScopedProjectRef | null): EnvironmentProject | null {
  return useAtomValue(ref === null ? EMPTY_PROJECT_ATOM : environmentProjects.projectAtom(ref));
}

export function useQuietThreadShell(ref: ScopedThreadRef | null): EnvironmentThreadShell | null {
  return useAtomValue(
    ref === null ? EMPTY_THREAD_SHELL_ATOM : environmentThreadShells.quietThreadShellAtom(ref),
  );
}

/** One field of the quiet shell; re-renders only when the selected value changes. */
export function useQuietThreadShellSelector<A>(
  ref: ScopedThreadRef | null,
  select: (shell: EnvironmentThreadShell | null) => A,
): A {
  return useAtomValue(
    ref === null ? EMPTY_THREAD_SHELL_ATOM : environmentThreadShells.quietThreadShellAtom(ref),
    select,
  );
}

export function useChildThreadInputs(ref: ScopedThreadRef) {
  return useAtomValue(environmentThreadShells.childThreadInputsAtom(ref));
}

export function useSideChats(ref: ScopedThreadRef) {
  return useAtomValue(environmentThreadShells.sideChatsAtom(ref));
}

/** Keyed reads; every thread is read only to place a v1 link its message's environment lacks. */
export function resolveThreadLink(
  read: <A>(atom: Atom.Atom<A>) => A,
  link: ThreadLink,
  messageEnvironmentId: EnvironmentId,
): ScopedThreadRef | null {
  const known = threadLinkCandidates(link, messageEnvironmentId).find((ref) => {
    if (read(environmentThreadShells.threadWorkspaceAtom(ref)) !== null) return true;
    const metadata = read(
      orchestrationEnvironment.threadLinkMetadata({
        environmentId: ref.environmentId,
        input: { threadIds: [ref.threadId] },
      }),
    );
    return AsyncResult.getOrElse(metadata, () => null)?.[ref.threadId] !== undefined;
  });
  if (known) return known;
  return link.environmentId === null
    ? guessThreadLinkRef(link, read(environmentThreadShells.threadRefsAtom))
    : scopeThreadRef(link.environmentId, link.threadId);
}

export function useEnvironmentServerConfig(
  environmentId: EnvironmentId | null,
): ServerConfig | null {
  return useAtomValue(
    environmentId === null
      ? EMPTY_SERVER_CONFIG_ATOM
      : serverEnvironment.configValueAtom(environmentId),
  );
}

/** Whether the environment turned its preview tunnel off; false until its config loads. */
export function useEnvironmentPreviewTunnelOff(environmentId: EnvironmentId | null): boolean {
  const config = useEnvironmentServerConfig(environmentId);
  return config !== null && !allowsPreviewTunnel(config);
}

export function useServerConfigs(): ReadonlyMap<EnvironmentId, ServerConfig> {
  return useAtomValue(environmentServerConfigsAtom);
}
