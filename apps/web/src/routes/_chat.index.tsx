import { workspaceAreaProps } from "../lib/workspaceFocus";
import { readNewThreadProjectRef } from "../lib/newThreadProject";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { deadlineAfter } from "@supaterm/client-runtime/clock";
import { scopeProjectRef } from "@supaterm/client-runtime/environment";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { LinkIcon, PlusIcon } from "@supaterm/icons";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { isLocalEnvironmentDisabled } from "../localEnvironment";
import { isElectron } from "../env";
import { NoProjectsHero } from "../components/NoProjectsHero";
import { sortScopedProjectsForSidebar } from "../components/Sidebar.logic";
import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useDeadlinePassed } from "../hooks/useDeadline";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import {
  readProject,
  useAllEnvironmentShellsBootstrapped,
  useProjects,
  useVisibleThreadShells,
} from "../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironment,
} from "../state/environments";
import { expectsPrimaryEnvironment, useEnvironmentShellHasSnapshot } from "../state/shell";
import { APP_DISPLAY_NAME } from "~/branding";
import { T, useGT } from "gt-react";

const PRIMARY_STARTUP_TIMEOUT_MS = 5_000;

function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedStaticOnboardingState />;
  }

  return <IndexDraftLanding />;
}

function IndexDraftLanding() {
  const projects = useProjects();
  const threads = useVisibleThreadShells();
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const primary = usePrimaryEnvironment();
  const primaryHasSnapshot = useEnvironmentShellHasSnapshot(primary?.environmentId ?? null);
  const connected = useConnectedEnvironmentIds();
  const handleNewThread = useNewThreadHandler();
  const router = useRouter();
  // Read at effect time; this page can stay mounted while the router is already navigating away.
  const isStillOnIndex = useEffectEvent(() => router.state.location.pathname === "/");
  const startingRef = useRef(false);
  const [startFailed, setStartFailed] = useState(false);
  const [retryRequest, setRetryRequest] = useState(0);

  // A linked machine's cache can beat primary discovery. Bound the wait in case
  // discovery fails before the primary even has a connection state.
  const [deadline] = useState(() => deadlineAfter(PRIMARY_STARTUP_TIMEOUT_MS));
  const phase = primary?.connection.phase ?? "available";
  const starting = phase === "available" || phase === "connecting";
  const waitingForPrimary =
    !bootstrapped &&
    !primaryHasSnapshot &&
    (starting || phase === "connected") &&
    expectsPrimaryEnvironment();
  const timedOut = useDeadlinePassed(waitingForPrimary ? deadline : null);

  const recentProjects = sortScopedProjectsForSidebar(
    projects.filter((project) => project.archivedAt == null),
    threads,
    "updated_at",
  );
  // Keep the primary's cached projects usable while it connects. If every
  // machine is offline, preserve the existing recency order.
  const availableProject = recentProjects.find(
    (project) =>
      connected.includes(project.environmentId) ||
      (starting && project.environmentId === primary?.environmentId),
  );
  const mostRecentProject =
    waitingForPrimary && !timedOut ? null : (availableProject ?? recentProjects[0] ?? null);

  const startDraft = (project: NonNullable<typeof mostRecentProject>) => {
    if (startingRef.current) {
      return;
    }
    const projectRef = scopeProjectRef(project.environmentId, project.id);
    if (readProject(projectRef) === null) {
      return;
    }
    startingRef.current = true;
    void handleNewThread(readNewThreadProjectRef(projectRef), { replace: true })
      .then((opened) => {
        if (opened === null) {
          startingRef.current = false;
          setRetryRequest((request) => request + 1);
        }
      })
      .catch(() => {
        startingRef.current = false;
        setStartFailed(true);
      });
  };

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- starts a draft thread in the most recent project and navigates to it while still on the index
  useEffect(() => {
    // Starting a draft after the user has left would replace the page they picked.
    if (mostRecentProject === null || !isStillOnIndex()) {
      return;
    }
    startDraft(mostRecentProject);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A draft abandoned for a removed project retries with the next one.
  }, [mostRecentProject, retryRequest, startDraft]);

  if (mostRecentProject !== null) {
    return startFailed ? (
      <DraftStartError
        onRetry={() => {
          setStartFailed(false);
          startDraft(mostRecentProject);
        }}
      />
    ) : null;
  }
  // A pending environment cannot prove the workspace is empty.
  return bootstrapped ? <NoProjectsHero /> : null;
}

function DraftStartError({ onRetry }: { readonly onRetry: () => void }) {
  const gt = useGT();
  const contentArea = workspaceAreaProps("home", 1, gt({ context: "the home screen" })`Home`);
  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      {isElectron ? <WorkspacePageHeader electron /> : null}
      <Empty className="flex-1">
        <EmptyHeader className="max-w-md">
          <EmptyTitle>
            <T>Couldn’t start a new thread</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>The project is still available. Try opening the draft again.</T>
          </EmptyDescription>
          <div className="mt-5 flex justify-center">
            <Button size="sm" onClick={onRetry}>
              <RefreshIcon size="md" />
              <T>Try again</T>
            </Button>
          </div>
        </EmptyHeader>
      </Empty>
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/")({
  component: ChatIndexRouteView,
});

function HostedStaticOnboardingState() {
  const gt = useGT();
  const localEnvironmentOff = isLocalEnvironmentDisabled();
  const description = localEnvironmentOff
    ? gt`The local environment is turned off. Connect a remote environment, or turn the local environment back on in Environments.`
    : gt`Open Environments and add that machine using its pairing link. This app must be able to reach it.`;

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b border-border">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-foreground md:text-muted-foreground/60">
              {APP_DISPLAY_NAME}
            </span>
          </div>
        </WorkspacePageHeader>

        <Empty className="flex-1">
          <div className="w-full max-w-xl rounded-3xl border border-border/55 bg-card/20 px-8 py-12 shadow-sm/5">
            <EmptyHeader className="max-w-none">
              <div className="mx-auto mb-5 flex size-11 items-center justify-center rounded-xl border border-border/70 bg-background/70 text-muted-foreground">
                <LinkIcon className="size-5" />
              </div>
              <EmptyTitle>
                <T>Connect to a computer running Supaterm</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>
                  This app connects to Supaterm running on your computer or a server. Start the
                  Supaterm desktop app or command-line server on that machine and keep it running.
                </T>
              </EmptyDescription>
              <EmptyDescription>{description}</EmptyDescription>
              <div className="mt-6 flex justify-center">
                <Button render={<Link to="/settings/connections" />} size="sm">
                  <PlusIcon className="size-4" />
                  <T>Open Environments</T>
                </Button>
              </div>
            </EmptyHeader>
          </div>
        </Empty>
      </div>
    </SidebarInset>
  );
}
