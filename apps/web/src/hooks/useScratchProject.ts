import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import { availableScratchWorkspaceRoot } from "@supaterm/client-runtime/operations/projects";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useContext } from "react";

import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { useComposerDraftStore } from "~/composerDraftStore";
import {
  type EnvironmentPresentation,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import {
  ALL_SIDEBAR_SCOPE,
  isInSidebarEnvironmentScope,
  type SidebarEnvironmentScope,
} from "../sidebarProjectGrouping";
import { useProjects } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { type NewThreadHandler, useNewThreadHandler } from "./useHandleNewThread";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import { msg, getMessages } from "gt-react";

async function reportScratchFailure(error: unknown, title?: string) {
  const m = await getMessages();
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: title ?? m(msg("Could not start without a project")),
      description: thrownErrorMessage(error, m) ?? m(msg("An error occurred.")),
    }),
  );
}

/** The primary (local) environment wins; `fallback` only applies when it offers no scratch root. */
export function pickScratchEnvironmentId(input: {
  readonly primary: EnvironmentId | null;
  readonly fallback: EnvironmentId | null;
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly scratchWorkspaceRootFor: (environmentId: EnvironmentId) => string | null;
  readonly scope?: SidebarEnvironmentScope;
}): EnvironmentId | null {
  const { primary, fallback, scope = ALL_SIDEBAR_SCOPE } = input;
  const available = (id: EnvironmentId) =>
    isInSidebarEnvironmentScope(scope, id) && input.scratchWorkspaceRootFor(id) !== null;
  if (primary !== null && available(primary)) return primary;
  if (fallback !== null && available(fallback)) return fallback;
  const offering = input.environmentIds.filter(available);
  return offering.length === 1 ? (offering[0] ?? null) : null;
}

type ScratchEnvironment = Pick<EnvironmentPresentation, "connection" | "serverConfig"> & {
  readonly environmentId: EnvironmentId;
};

export function createScratchProjectActions(input: {
  readonly environments: () => ReadonlyArray<ScratchEnvironment>;
  readonly primaryEnvironmentId: () => EnvironmentId | null;
  readonly projects: () => ReadonlyArray<EnvironmentProject>;
  readonly registry: AtomRegistry.AtomRegistry;
  readonly handleNewThread: NewThreadHandler;
}) {
  const scratchWorkspaceRootFor = (environmentId: EnvironmentId | null): string | null => {
    const environment = input.environments().find((entry) => entry.environmentId === environmentId);
    if (!environment) return null;
    return availableScratchWorkspaceRoot({
      environmentId: environment.environmentId,
      connectionPhase: environment.connection.phase,
      serverConfig: environment.serverConfig,
      projects: input.projects(),
    });
  };

  const scratchEnvironmentId = (
    fallback: EnvironmentId | null,
    scope: SidebarEnvironmentScope = ALL_SIDEBAR_SCOPE,
  ): EnvironmentId | null =>
    pickScratchEnvironmentId({
      scope,
      primary: input.primaryEnvironmentId(),
      fallback,
      environmentIds: input.environments().map((environment) => environment.environmentId),
      scratchWorkspaceRootFor,
    });

  const openScratchProject = async (
    environmentId: EnvironmentId,
    failureTitle?: string,
  ): Promise<EnvironmentProject | null> => {
    const command = projectEnvironment.openScratch;
    const result = await runAtomCommand(
      input.registry,
      command,
      { environmentId, input: {} },
      { label: command.label, reportFailure: false, reportDefect: true },
    );
    if (result._tag === "Success") return result.value;
    if (!isAtomCommandInterrupted(result)) {
      await reportScratchFailure(squashAtomCommandFailure(result), failureTitle);
    }
    return null;
  };

  const startScratchThread = async (environmentId: EnvironmentId, prompt?: string) => {
    const project = await openScratchProject(environmentId);
    if (!project) return;
    const opened = await input
      .handleNewThread(scopeProjectRef(project.environmentId, project.id))
      .catch(async (error: unknown) => {
        await reportScratchFailure(error);
        return null;
      });
    if (opened && prompt !== undefined) {
      useComposerDraftStore.getState().setPrompt(opened.draftId, prompt);
    }
  };

  return { scratchWorkspaceRootFor, scratchEnvironmentId, openScratchProject, startScratchThread };
}

export function useScratchProject() {
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const registry = useContext(RegistryContext);
  const handleNewThread = useNewThreadHandler();
  return createScratchProjectActions({
    environments: () => environments,
    primaryEnvironmentId: () => primaryEnvironmentId,
    projects: () => projects,
    registry,
    handleNewThread,
  });
}
