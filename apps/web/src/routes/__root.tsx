import { ThreadHandoffDialogHost } from "../components/chat/ThreadHandoffDialog";
import { ThreadWorkspaceDialogHost } from "../components/chat/ThreadWorkspaceDialog";
import { CheckIcon, CopyIcon } from "@supaterm/icons";
import { useBroadcastMode } from "~/hooks/useBroadcastMode";
import type { ServerLifecycleWelcomePayload } from "@supaterm/contracts/server";
import {
  Outlet,
  Link,
  createRootRoute,
  type ErrorComponentProps,
  useLocation,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";

import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState, type ErrorInfo } from "react";
import { createStore, useStore } from "zustand";

import { APP_DISPLAY_NAME, APP_VERSION } from "../branding";
import { AppSidebarLayout } from "../components/AppSidebarLayout";
import { CommandPalette } from "../components/CommandPaletteHost";
import { CustomSnoozeDialogHost } from "../components/LazyRootDialogs";
import { AddProjectToMachineDialogHost } from "../components/AddProjectToMachineDialog";
import { ThreadGroupDialogHost } from "../components/ThreadGroupDialog";
import { ThreadPopoutHost } from "../components/ThreadPopoutHost";
import { GuestShareDialogHost } from "../components/chat/GuestShareControls";
import { CaptainLinkDialogHost } from "../components/CaptainLinkDialog";
import { ConfirmDialogHost } from "../components/ConfirmDialogHost";
import { WorktreeLayoutApprovalDialogHost } from "../components/WorktreeLayoutApprovalDialogHost";
import { DevReplayHost } from "../components/DevReplayHost";
import { FirstRunGate } from "../components/onboarding/FirstRunGate";
import { SshPasswordPromptDialog } from "../components/desktop/SshPasswordPromptDialog";
import { DesktopWebLinkCoordinator } from "../components/desktop/DesktopWebLinkCoordinator";
import { DesktopAppActivationCoordinator } from "../components/desktop/DesktopAppActivationCoordinator";
import { MissionControlActivity } from "../components/desktop/MissionControlActivity";
import { RunningThreadKeepAlive } from "../components/desktop/RunningThreadKeepAlive";
import { getCodexMicroBridge } from "../components/codexMicro/codexMicroBridge";
import { SidePulseCoordinator } from "../components/sidePulse/SidePulseCoordinator";
import { ReopenClosedViewShortcut } from "../components/ReopenClosedViewShortcut";
import { isShellLessPage } from "../components/sidebar/mainAppLocation";
import { FleetPairingCoordinator } from "../components/FleetPairingCoordinator";
import { ProjectCloneToastCoordinator } from "../components/ProjectCloneToastCoordinator";
import { ChatGptWelcomeCoordinator } from "../components/settings/ChatGptWelcomeCoordinator";
import { ThemeEditorHost } from "../components/settings/ThemeEditorHost";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import { SharedTooltipProvider } from "../components/ui/shared-tooltip";
import { AnchoredToastProvider, ToastProvider } from "../components/ui/toast";
import { isElectron } from "../env";
import { cn } from "../lib/utils";
import { configureClientTracing } from "../observability/clientTracing";
import { resolveRootAuthGateState } from "../earlyDesktopStart";
import { hasHostedPairingRequest } from "../hostedPairing";
import { isRelayCompanion } from "../lib/relayCompanion";
import { isLocalEnvironmentDisabled } from "../localEnvironment";
import { useAtomValue } from "@effect/atom-react";
import { primaryServerWelcomeAtom } from "../state/server";

import { isChunkLoadError } from "../lib/chunkReloadGuard";
import { msg, T, useGT, Var, type M, useMessages } from "gt-react";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";

const CodexMicroCoordinator = lazy(() =>
  import("../components/codexMicro/CodexMicroCoordinator").then((module) => ({
    default: module.CodexMicroCoordinator,
  })),
);

const caughtRenderError = createStore<{ error: unknown; componentStack: string } | null>(
  () => null,
);

// Confirming a hosted pairing link strips its token from the URL, which reloads the routes; the
// page must stay on its result instead of falling through to the hosted app.
let hostedPairingPageOpened = false;

export const Route = createRootRoute({
  beforeLoad: async ({ location }) => {
    if (location.pathname !== "/pair") hostedPairingPageOpened = false;
    if (
      location.pathname === "/pair" &&
      (hostedPairingPageOpened || hasHostedPairingRequest(new URL(window.location.href)))
    ) {
      hostedPairingPageOpened = true;
      return {
        authGateState: {
          status: "hosted-pairing",
        } as const,
      };
    }

    if (isLocalEnvironmentDisabled() || isRelayCompanion()) {
      return {
        authGateState: {
          status: "hosted-static",
        } as const,
      };
    }

    const authGateState = await resolveRootAuthGateState();
    if (authGateState.status === "authenticated") {
      // Idempotent, so every navigation can ask for it.
      void configureClientTracing();
    }
    return {
      authGateState,
    };
  },
  component: RootRouteView,
  errorComponent: RootRouteErrorView,
  // Router types omit it, but its CatchBoundary passes React's ErrorInfo as the second argument.
  onCatch: (error, info?: ErrorInfo) => {
    if (info?.componentStack) {
      caughtRenderError.setState({ error, componentStack: info.componentStack }, true);
    }
  },
  notFoundComponent: RootRouteNotFoundView,
  head: () => ({
    meta: [{ name: "title", content: APP_DISPLAY_NAME }],
  }),
});

function RootRouteNotFoundView() {
  return (
    <SidebarInset className="min-h-0 overflow-hidden overscroll-y-none">
      <Empty className="flex-1">
        <EmptyHeader className="max-w-md">
          <EmptyTitle>
            <T>Page not found</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>
              This link doesn’t point to a page in <Var>{APP_DISPLAY_NAME}</Var>. Go home to choose
              a project or start a thread.
            </T>
          </EmptyDescription>
          <div className="mt-5 flex justify-center">
            <Button size="sm" render={<Link to="/" replace />}>
              <T>Go home</T>
            </Button>
          </div>
        </EmptyHeader>
      </Empty>
    </SidebarInset>
  );
}

function RootRouteView() {
  useBroadcastMode(window);
  // Above every branch: app services raise toasts for the whole page, so the surface they write to
  // must not unmount when the root switches branches (for example /welcome to the app shell).
  return (
    <ToastProvider>
      <AnchoredToastProvider>
        {/* One tooltip for every trigger in the app: mounting a tooltip per trigger made opening a
            thread, panel or message pay for tooltips nobody hovers. */}
        <SharedTooltipProvider>
          <RootRouteBranch />
        </SharedTooltipProvider>
      </AnchoredToastProvider>
    </ToastProvider>
  );
}

function RootRouteBranch() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const { authGateState } = Route.useRouteContext();
  const primaryEnvironmentAuthenticated = authGateState.status === "authenticated";
  // A sync IPC read; the setting only changes across a relaunch.
  const [localEnvironmentDisabled] = useState(isLocalEnvironmentDisabled);
  const isWelcome = /^\/welcome\/?$/.test(pathname);
  // Once true, stays true: a visit to /welcome means the bootstrap already chose a route.
  const [returningFromWelcome, setReturningFromWelcome] = useState(isWelcome);
  if (isWelcome && !returningFromWelcome) setReturningFromWelcome(true);

  if (isShellLessPage(pathname)) return <Outlet />;

  if (authGateState.status !== "authenticated" && authGateState.status !== "hosted-static") {
    return <Outlet />;
  }

  // Settings can reopen /welcome mid-session, so it mounts everything the app does except the
  // first-run gate and the event router, whose first navigation would leave the page.
  const appHosts = (
    <>
      {/* Pairing links confirm through ConfirmDialogHost, so this mounts alongside it. */}
      {primaryEnvironmentAuthenticated || localEnvironmentDisabled ? (
        <>
          <DesktopWebLinkCoordinator />
        </>
      ) : null}
      {isElectron ? <RunningThreadKeepAlive /> : null}
      <SshPasswordPromptDialog />
      <ReopenClosedViewShortcut />
      <ConfirmDialogHost />
      <WorktreeLayoutApprovalDialogHost />
      <CustomSnoozeDialogHost />
      <ThreadGroupDialogHost />
      <GuestShareDialogHost />
      <ProjectCloneToastCoordinator />
      {primaryEnvironmentAuthenticated ? <FleetPairingCoordinator /> : null}
      <ThreadHandoffDialogHost />
      <ThreadWorkspaceDialogHost />
      <CaptainLinkDialogHost />
      <AddProjectToMachineDialogHost />
      {import.meta.env.DEV && primaryEnvironmentAuthenticated ? <DevReplayHost /> : null}
    </>
  );
  const appShell = (
    <CommandPalette>
      {getCodexMicroBridge() === null ? null : (
        <Suspense fallback={null}>
          <CodexMicroCoordinator />
        </Suspense>
      )}
      {window.desktopBridge?.setMissionControlActivity ? <MissionControlActivity /> : null}
      <SidePulseCoordinator />
      {/* Setup starts with an empty workspace, so the Welcome page has no thread list. */}
      <AppSidebarLayout showSidebar={!isWelcome}>
        <Outlet />
      </AppSidebarLayout>
      <ThreadPopoutHost />
    </CommandPalette>
  );

  return (
    <>
      <ChatGptWelcomeCoordinator />
      {/* Outside the Welcome/app branch: leaving Welcome remounts that subtree, which would drop
          an activation in flight, such as the one that opens a project from Welcome. */}
      {primaryEnvironmentAuthenticated || localEnvironmentDisabled ? (
        <DesktopAppActivationCoordinator />
      ) : null}
      {isWelcome ? (
        <>
          {appHosts}
          {appShell}
        </>
      ) : (
        <FirstRunGate
          enabled={primaryEnvironmentAuthenticated}
          hostedStatic={authGateState.status === "hosted-static"}
        >
          {appHosts}
          {primaryEnvironmentAuthenticated ? (
            <EventRouter skipInitialBootstrapNavigation={returningFromWelcome} />
          ) : null}
          {/* The relay companion is "hosted-static", not authenticated, and needs it too. */}
          {appShell}
        </FirstRunGate>
      )}
      {/* Above both shells and the router: a theme draft is judged by walking the app, so the
        editor has to survive navigation away from settings, including to /welcome. */}
      <ThemeEditorHost />
    </>
  );
}

function RootRouteErrorView({ error }: ErrorComponentProps) {
  useBroadcastMode(window);
  const gt = useGT();
  const router = useRouter();
  const message = errorMessage(error, useMessages()) ?? gt`An unexpected router error occurred.`;
  // Router pathname rather than window.location: desktop uses hash history, where the window path is always "/".
  const pathname = useLocation({ select: (location) => location.pathname });
  const componentStack = useStore(caughtRenderError, (caught) =>
    caught?.error === error ? caught.componentStack : null,
  );
  const report = errorReport(error, pathname, componentStack);

  return (
    <StandalonePage>
      <StandalonePageHeader title={gt`Something went wrong.`} description={message} />

      <div className="mt-5 flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() =>
            isChunkLoadError(error) ? window.location.reload() : void router.invalidate()
          }
        >
          <T>Try again</T>
        </Button>
        <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
          <T>Reload app</T>
        </Button>
        <CopyErrorButton report={report} />
      </div>

      <div className="mt-5 overflow-hidden rounded-lg border border-border/70 bg-background/55">
        <p className="px-3 py-1.5 text-xs font-medium text-muted-foreground">
          <T>Error report</T>
        </p>
        <pre className="max-h-64 overflow-auto border-t border-border/70 bg-background/80 px-3 py-2 text-xs whitespace-pre-wrap text-foreground/85">
          {report}
        </pre>
      </div>
    </StandalonePage>
  );
}

function CopyErrorButton({ report }: { report: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "error-report",
      unavailableMessage: msg("Clipboard API is unavailable while copying error-report."),
      failureMessage: msg("Failed to copy error-report to the clipboard."),
    },
  });

  const Icon = isCopied ? CheckIcon : CopyIcon;
  return (
    <Button size="sm" variant="outline" onClick={() => copyToClipboard(report)}>
      <Icon className={cn(isCopied && "text-success")} />
      {isCopied ? gt`Copied` : gt`Copy error`}
    </Button>
  );
}

function errorMessage(error: unknown, m: M): string | null {
  const detail = errorDisplayMessage(error, m);
  if (detail !== null) return detail;

  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }

  return null;
}

function errorDetails(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? error.message;
  }

  if (typeof error === "string") {
    return error;
  }

  try {
    return JSON.stringify(error, null, 2);
  } catch {
    // oxlint-disable-next-line supaterm/no-untranslated-copy -- error report pasted into bug reports
    return "No additional error details are available.";
  }
}

const MAX_ERROR_CAUSE_DEPTH = 5;

/**
 * Takes the pathname only so tokens in the query never land on the clipboard.
 */
function errorReport(error: unknown, pathname: string, componentStack: string | null): string {
  const lines = [
    `${APP_DISPLAY_NAME} ${APP_VERSION}`,
    `Path: ${pathname}`,
    `Time: ${new Date().toISOString()}`,
    "",
    errorDetails(error),
  ];
  let cause = error instanceof Error ? error.cause : undefined;
  for (let depth = 0; cause !== undefined && depth < MAX_ERROR_CAUSE_DEPTH; depth += 1) {
    lines.push("", "Caused by:", errorDetails(cause));
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  if (componentStack) lines.push("", `Component stack:${componentStack.trimEnd()}`);
  return lines.join("\n");
}

function EventRouter({
  skipInitialBootstrapNavigation,
}: {
  readonly skipInitialBootstrapNavigation: boolean;
}) {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (loc) => loc.pathname });
  const serverWelcome = useAtomValue(primaryServerWelcomeAtom);
  const readPathname = useEffectEvent(() => pathname);
  const handledBootstrapThreadIdRef = useRef<string | null>(null);
  const skipInitialBootstrapNavigationRef = useRef(skipInitialBootstrapNavigation);

  const handleWelcome = useEffectEvent((payload: ServerLifecycleWelcomePayload | null) => {
    if (!payload) return;

    void (async () => {
      if (!payload.bootstrapProjectId || !payload.bootstrapThreadId) {
        return;
      }
      if (readPathname() !== "/") {
        return;
      }
      if (skipInitialBootstrapNavigationRef.current) {
        skipInitialBootstrapNavigationRef.current = false;
        handledBootstrapThreadIdRef.current = payload.bootstrapThreadId;
        return;
      }
      if (handledBootstrapThreadIdRef.current === payload.bootstrapThreadId) {
        return;
      }
      await navigate({
        to: "/$environmentId/$threadId",
        params: {
          environmentId: payload.environment.environmentId,
          threadId: payload.bootstrapThreadId,
        },
        replace: true,
      });
      handledBootstrapThreadIdRef.current = payload.bootstrapThreadId;
    })().catch(() => undefined);
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- expands the bootstrap project in the UI store and navigates the router on a server welcome
  useEffect(() => {
    handleWelcome(serverWelcome);
  }, [serverWelcome]);

  return null;
}
