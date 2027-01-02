import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  canCreateProjectInEnvironment,
  getAddProjectInitialQuery,
  getCloneDestinationPath,
  getCloneDirectoryName,
  getCloneDirectoryPath,
} from "@supaterm/client-runtime/operations/projects";
import {
  findPromptLinkProjects,
  findPromptLinkPullRequestThread,
  pickPromptLinkPullRequestThread,
  resolvePromptLinkModelSelection,
} from "@supaterm/client-runtime/prompt-links";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId, ProjectId } from "@supaterm/contracts/baseSchemas";
import {
  type NewThreadLink,
  type PromptLinkRepository,
  promptLinkRepositoryName,
} from "@supaterm/shared/promptLinks";
import { useAtomValue } from "@effect/atom-react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useScratchProject } from "~/hooks/useScratchProject";
import { readNewThreadProject } from "~/lib/newThreadProject";
import { newProjectId } from "~/lib/utils";
import { readThreadShells, useProjects, waitForProject } from "~/state/entities";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { environmentPresentations } from "~/state/presentation";
import { allReachableShellsLiveAtom, environmentShell } from "~/state/shell";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { useAtomCommand } from "~/state/use-atom-command";

import { usePullRequestHandoffs } from "../pullRequest/usePullRequestActions";
import { sortScopedProjectsForSidebar } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { placeLinkedPrompt, warnAboutHiddenCharacters } from "./linkedPrompt";
import { T, useGT, useMessages, Var } from "gt-react";

type LinkState =
  | { readonly status: "opening" }
  | { readonly status: "opened" }
  | { readonly status: "failed"; readonly message: string; readonly title?: string }
  | { readonly status: "missing-repository"; readonly repository: PromptLinkRepository }
  | {
      readonly status: "pull-request-checkout";
      readonly project: EnvironmentProject;
    };

const openedLinkKeys = new Set<string>();

type PullRequestThreadLookup = {
  readonly targets: ReadonlyArray<readonly [environmentId: EnvironmentId, projectId: ProjectId]>;
  readonly repository: string;
  readonly number: number;
};

// A pull request's thread can be an older done thread no shell holds, so ask every
// environment with the repository.
const pullRequestThreadLookupAtom = Atom.family((key: string) => {
  const { targets, repository, number } = JSON.parse(key) as PullRequestThreadLookup;
  return Atom.make((get) =>
    pickPromptLinkPullRequestThread(
      targets
        // A shell that is not live cannot answer, and its lookup would wait forever.
        .filter(([environmentId]) => get(environmentShell.statusAtom(environmentId)) === "live")
        .map(([environmentId, projectId]) => ({
          environmentId,
          result: get(
            pullRequestEnvironment.linkedThreadsUncached({
              environmentId,
              input: { projectId, repository, number },
            }),
          ),
        })),
    ),
  ).pipe(Atom.withLabel(`web-prompt-link-pull-request-thread:${key}`));
});

const NO_PULL_REQUEST_THREAD_LOOKUP = Atom.make(null);

export function NewThreadLinkView({ link }: { readonly link: NewThreadLink }) {
  const m = useMessages();
  const gt = useGT();
  const locationKey = useLocation({ select: (location) => location.state.__TSR_key ?? "" });
  const navigate = useNavigate();
  const ready = useAtomValue(allReachableShellsLiveAtom);
  const projects = useProjects();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const handleNewThread = useNewThreadHandler();
  const { scratchEnvironmentId, openScratchProject } = useScratchProject();
  const startProjectClone = useAtomCommand(sourceControlEnvironment.startProjectClone, {
    reportFailure: false,
  });
  const [state, setState] = useState<LinkState>(() =>
    openedLinkKeys.has(locationKey) ? { status: "opened" } : { status: "opening" },
  );
  const startedRef = useRef(false);

  const recentProjects = (threads: ReadonlyArray<EnvironmentThreadShell>) =>
    sortScopedProjectsForSidebar(
      projects.filter((project) => project.isScratch !== true),
      threads,
      "updated_at",
    );

  const lastActiveEnvironmentId = () => {
    let latest: EnvironmentThreadShell | undefined;
    for (const thread of readThreadShells()) {
      if (latest === undefined || thread.updatedAt > latest.updatedAt) latest = thread;
    }
    return latest?.environmentId ?? primaryEnvironmentId;
  };

  const openDraft = async (project: EnvironmentProject, extraPrompt?: string) => {
    const opened = await handleNewThread(scopeProjectRef(project.environmentId, project.id), {
      replace: true,
    }).catch(() => null);
    if (opened === null) {
      openedLinkKeys.delete(locationKey);
      setState({ status: "failed", message: gt`Supaterm could not open a new thread.` });
      return;
    }
    setState({ status: "opened" });
    const notes: Array<string> = [];
    if (link.kind === "new" && link.provider !== null) {
      const config = environments.find(
        (environment) => environment.environmentId === project.environmentId,
      )?.serverConfig;
      const providers =
        appAtomRegistry
          .get(environmentPresentations.providersByEnvironmentAtom)
          .get(project.environmentId) ?? [];
      const resolved = resolvePromptLinkModelSelection(
        providers,
        { provider: link.provider, model: link.model },
        config ? { settings: config.settings, projectId: project.id } : undefined,
      );
      if (resolved !== null) {
        useComposerDraftStore.getState().setModelSelection(opened.draftId, resolved.selection, {
          explicit: true,
          replaceOptions: true,
        });
      }
      if (resolved === null || !resolved.exact) {
        notes.push(
          resolved === null
            ? `The link asked for ${link.provider}, which is unavailable in this project, so your default model is used.`
            : `The link asked for ${link.model}, which ${link.provider} does not offer here, so its default model is used.`,
        );
      }
    }
    const text = [link.prompt?.text, extraPrompt].filter(Boolean).join("\n\n");
    if (text.length === 0) return;
    placeLinkedPrompt(
      opened.draftId,
      { text, hiddenCharacters: link.prompt?.hiddenCharacters ?? 0 },
      notes,
      m,
    );
  };

  const openWithoutProject = async () => {
    setState({ status: "opening" });
    const environmentId = scratchEnvironmentId(lastActiveEnvironmentId());
    const project = environmentId === null ? null : await openScratchProject(environmentId);
    if (project === null) {
      openedLinkKeys.delete(locationKey);
      setState({
        status: "failed",
        message: gt`None of your machines can start a thread without a project right now.`,
      });
      return;
    }
    await openDraft(project, link.kind === "pull-request" ? link.pullRequest.url : undefined);
  };

  const cloneRepository = async (repository: PromptLinkRepository) => {
    const canClone = (entry: (typeof environments)[number]) =>
      canCreateProjectInEnvironment(entry.connection.phase) &&
      entry.serverConfig?.newProjectsRoot != null;
    const lastActiveId = lastActiveEnvironmentId();
    const lastActive = environments.find((entry) => entry.environmentId === lastActiveId);
    // Without thread history or a local server, the only machine that can clone is the clear choice.
    const cloneable = environments.filter(canClone);
    const environment =
      lastActive !== undefined && canClone(lastActive)
        ? lastActive
        : cloneable.length === 1
          ? cloneable[0]
          : undefined;
    const environmentId = environment?.environmentId ?? null;
    const serverConfig = environment?.serverConfig ?? null;
    const newProjectsRoot = serverConfig?.newProjectsRoot ?? null;
    if (environmentId === null || serverConfig === null || newProjectsRoot === null) {
      setState({
        status: "failed",
        message: gt`This machine cannot clone from a link. Update Supaterm on it, or clone the repository from the command palette.`,
      });
      return;
    }
    setState({ status: "opening" });
    const remoteUrl = repository.url;
    const settings = serverConfig.settings;
    const result = await startProjectClone({
      environmentId,
      input: {
        projectId: newProjectId(),
        title: getCloneDirectoryName(remoteUrl),
        createdAt: new Date().toISOString(),
        remoteUrl,
        destinationPath: getCloneDestinationPath(
          settings.ghqCloneLayout
            ? getAddProjectInitialQuery(settings.addProjectBaseDirectory)
            : (serverConfig.newProjectDestination ?? newProjectsRoot),
          getCloneDirectoryPath(remoteUrl, settings.ghqCloneLayout === true),
        ),
      },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Clone failed`,
            description: error instanceof Error ? error.message : gt`An error occurred.`,
          }),
        );
      }
      setState({ status: "missing-repository", repository });
      return;
    }
    const project = await waitForProject(
      scopeProjectRef(environmentId, result.value.projectId),
      5_000,
    ).catch(() => null);
    if (project === null) {
      setState({
        status: "failed",
        message: gt`The clone started, but its project did not appear.`,
      });
      return;
    }
    if (link.kind === "pull-request") {
      setState({
        status: "failed",
        title: gt`Cloning ${{ repository: promptLinkRepositoryName(repository) }}`,
        message: gt`Open this link again when the clone finishes.`,
      });
      return;
    }
    await openDraft(project);
  };

  const deciding = ready && state.status === "opening";
  const decisionThreads = deciding ? readThreadShells() : [];
  const localPullRequestThread =
    deciding && link.kind === "pull-request"
      ? findPromptLinkPullRequestThread(decisionThreads, link.pullRequest)
      : undefined;
  // Mounted only while deciding, so "Open it again" asks the server again.
  const lookupProjects =
    ready &&
    state.status === "opening" &&
    link.kind === "pull-request" &&
    localPullRequestThread === undefined
      ? findPromptLinkProjects(recentProjects(decisionThreads), link.pullRequest.repository)
      : [];
  const serverPullRequestThread = useAtomValue(
    link.kind === "pull-request" && lookupProjects.length > 0
      ? pullRequestThreadLookupAtom(
          JSON.stringify({
            targets: lookupProjects.map((project) => [project.environmentId, project.id]),
            repository: link.pullRequest.repository.path,
            number: link.pullRequest.number,
          } satisfies PullRequestThreadLookup),
        )
      : NO_PULL_REQUEST_THREAD_LOOKUP,
  );

  const start = useEffectEvent(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    if (link.kind === "pull-request") {
      const thread = localPullRequestThread ?? serverPullRequestThread ?? undefined;
      if (thread !== undefined) {
        openedLinkKeys.add(locationKey);
        setState({ status: "opened" });
        const threadRef = scopeThreadRef(thread.environmentId, thread.id);
        if (link.prompt !== null) placeLinkedPrompt(threadRef, link.prompt, undefined, m);
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: thread.environmentId, threadId: thread.id },
          replace: true,
        });
        return;
      }
    }
    const repository = link.kind === "new" ? link.repository : link.pullRequest.repository;
    if (repository === null) {
      openedLinkKeys.add(locationKey);
      void openWithoutProject();
      return;
    }
    const recentProject = findPromptLinkProjects(recentProjects(decisionThreads), repository)[0];
    const project = recentProject && readNewThreadProject(recentProject);
    if (project === undefined) {
      setState({ status: "missing-repository", repository });
      return;
    }
    if (link.kind === "pull-request") {
      setState({ status: "pull-request-checkout", project });
      return;
    }
    openedLinkKeys.add(locationKey);
    void openDraft(project);
  });

  const decided = serverPullRequestThread !== undefined;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- launches the link in a microtask once its lookups settle: navigates, clones, or opens a draft
  useEffect(() => {
    if (ready && decided && state.status === "opening") {
      let active = true;
      queueMicrotask(() => {
        if (active) start();
      });
      return () => {
        active = false;
      };
    }
  }, [ready, decided, state.status]);

  switch (state.status) {
    case "opening":
      return <LinkPage title={gt`Opening the link…`} />;
    case "opened":
      return (
        <LinkPage title={gt`This link is open`}>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              openedLinkKeys.delete(locationKey);
              startedRef.current = false;
              setState({ status: "opening" });
            }}
          >
            <T>Open it again</T>
          </Button>
        </LinkPage>
      );
    case "failed":
      return <LinkFailedPage title={state.title} description={state.message} />;
    case "missing-repository": {
      const name = promptLinkRepositoryName(state.repository);
      return (
        <LinkPage
          title={
            <T>
              You don’t have{" "}
              <bdi className="inline-block max-w-full">
                <Var>{name}</Var>
              </bdi>
            </T>
          }
          description={gt`Clone it to work on it here, or start without a project.`}
        >
          <Button size="sm" onClick={() => void cloneRepository(state.repository)}>
            <T>Clone repository</T>
          </Button>
          <Button size="sm" variant="outline" onClick={() => void openWithoutProject()}>
            <T>Use without project</T>
          </Button>
        </LinkPage>
      );
    }
    case "pull-request-checkout":
      return link.kind === "pull-request" ? (
        <PullRequestLinkCheckout link={link} project={state.project} />
      ) : null;
  }
}

/**
 * The checkout runs the project's setup script on code from the pull request, so a link alone
 * never starts it.
 */
function PullRequestLinkCheckout({
  link,
  project,
}: {
  readonly link: Extract<NewThreadLink, { kind: "pull-request" }>;
  readonly project: EnvironmentProject;
}) {
  const gt = useGT();
  const m = useMessages();
  const locationKey = useLocation({ select: (location) => location.state.__TSR_key ?? "" });
  const { handoff, startHandoff } = usePullRequestHandoffs({
    environmentId: project.environmentId,
    detail: {
      projectId: project.id,
      workspaceRoot: project.workspaceRoot,
      url: link.pullRequest.url,
    },
  });
  const warnedRef = useRef(false);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- shows the hidden-characters warning toast once per linked prompt
  useEffect(() => {
    if (warnedRef.current || link.prompt === null) return;
    warnedRef.current = true;
    warnAboutHiddenCharacters(link.prompt, m);
  }, [link.prompt, m]);
  const { repository, number } = link.pullRequest;
  return (
    <LinkPage
      title={gt`Check out ${{ pullRequest: `${promptLinkRepositoryName(repository)}#${number}` }}?`}
      description={gt`This puts the pull request’s code in a new worktree and runs your project’s setup script on it.`}
    >
      <Button
        size="sm"
        disabled={handoff !== null}
        onClick={async () => {
          openedLinkKeys.add(locationKey);
          const result = await startHandoff(
            "prompt-link",
            link.prompt === null ? null : { prompt: link.prompt.text },
          );
          if (result === "failed") openedLinkKeys.delete(locationKey);
        }}
      >
        {handoff !== null ? gt`Checking out…` : gt`Check out`}
      </Button>
    </LinkPage>
  );
}

export function LinkFailedPage({
  title,
  description,
}: {
  readonly title?: string | undefined;
  readonly description: string;
}) {
  const gt = useGT();
  return (
    <LinkPage title={title ?? gt`Could not open the link`} description={description}>
      <Button size="sm" render={<Link to="/" replace />}>
        <T>Start a new thread</T>
      </Button>
    </LinkPage>
  );
}

function LinkPage({
  title,
  description,
  children,
}: {
  readonly title: ReactNode;
  readonly description?: string;
  readonly children?: ReactNode;
}) {
  return (
    <SidebarInset className="min-h-0 overflow-hidden overscroll-y-none">
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <Empty className="flex-1">
        <EmptyHeader className="max-w-md">
          <EmptyTitle>{title}</EmptyTitle>
          {description ? <EmptyDescription>{description}</EmptyDescription> : null}
          {children ? (
            <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>
          ) : null}
        </EmptyHeader>
      </Empty>
    </SidebarInset>
  );
}
