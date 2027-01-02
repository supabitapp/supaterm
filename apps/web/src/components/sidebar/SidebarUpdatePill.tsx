import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import type { DesktopBridge, DesktopUpdateState } from "@supaterm/contracts/ipc";
import { managedUpdatesDenial } from "@supaterm/contracts/managedPolicy";
import { CircleArrowUpIcon, TriangleAlertIcon } from "@supaterm/icons";
import { desktopDownloadPage } from "@supaterm/shared/cliRelease";
import * as Schema from "effect/Schema";
import { type ComponentProps, type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { settlePromise, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import { requestConfirmDialog } from "../../confirmDialog";
import { isElectron } from "../../env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { ensureLocalApi } from "../../localApi";
import { desktopUpdateRestart } from "../../state/desktopUpdateRestart";
import {
  revealDesktopUpdate,
  useDesktopUpdateState,
  useIsDesktopUpdateRevealed,
} from "../../state/desktopUpdate";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  canCheckForUpdate,
  getArm64IntelBuildWarningDescription,
  getDesktopUpdateActionError,
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateInstallConfirmationMessage,
  getDesktopUpdateReleasesBehindLabel,
  getOfferedDesktopUpdateVersion,
  isDesktopUpdateButtonDisabled,
  manualUpdateGuidance,
  resolveDesktopUpdateButtonAction,
  shouldShowArm64IntelBuildWarning,
} from "../desktopUpdate.logic";
import { showDesktopUpdateDownloadedToast } from "../desktopUpdate.toast";
import { useAtomValue } from "@effect/atom-react";
import { providerUpdateCheckFailedAtom, useCheckProviderUpdates } from "../ProviderUpdatesAction";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import {
  Popover,
  PopoverCreateHandle,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from "../ui/popover";
import { SidebarMenuItem } from "../ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  DesktopUpdateStatusIcon,
  ReleasesBehindBadge,
  type DesktopUpdateStatusIconState,
} from "./DesktopUpdateStatusIcon";
import {
  SidebarUpdateReleaseNotes,
  UpdateReleaseNotesDisclosure,
} from "./SidebarUpdateReleaseNotes";
import { SidebarUpdateCapsule } from "./SidebarUpdateCapsule";
import { UpdateEverythingDialog } from "./UpdateEverythingDialog";
import type { UpdateEverythingRun, UpdateRunLocalState } from "./updateEverything.logic";
import {
  clearSavedUpdateEverythingResult,
  saveUpdateEverythingResult,
  useUpdateEverythingRun,
} from "./updateEverythingRun";
import { type ReportLocalUpdateError, useUpdateEverything } from "./useUpdateEverything";
import { msg, T, useGT, useMessages, getMessages } from "gt-react";

type SidebarUpdatePopoverChangeDetails = Parameters<
  NonNullable<ComponentProps<typeof Popover>["onOpenChange"]>
>[1];
type SidebarUpdatePopoverHandle = ReturnType<typeof PopoverCreateHandle>;

export function shouldUseSidebarUpdateReleaseNotesPopover(
  state: DesktopUpdateState | null,
): boolean {
  return (state?.releaseNotes.length ?? 0) > 0;
}

function handleSidebarUpdateReleaseNotesPopoverOpenChange(
  _open: boolean,
  details: Pick<SidebarUpdatePopoverChangeDetails, "reason" | "cancel">,
): void {
  if (details.reason === "trigger-press") details.cancel();
}

function openSidebarUpdateReleaseNotesPopoverOnForwardTab(
  event: { readonly key: string; readonly shiftKey: boolean },
  handle: Pick<SidebarUpdatePopoverHandle, "open">,
  triggerId: string,
): void {
  if (event.key !== "Tab" || event.shiftKey) return;
  // Hover-open popovers do not manage focus. Promote this one before native Tab runs.
  flushSync(() => handle.open(triggerId));
}

function resolveSidebarUpdateIconStatus({
  action,
  showsEverything,
  run,
  isDownloading,
}: {
  readonly action: ReturnType<typeof resolveDesktopUpdateButtonAction>;
  readonly showsEverything: boolean;
  readonly run: UpdateEverythingRun | null;
  readonly isDownloading: boolean;
}): DesktopUpdateStatusIconState | null {
  if (isDownloading) return "downloading";
  if (run !== null) {
    return run.localVersion !== null && action === "install" ? "downloaded" : "everything";
  }
  if (showsEverything) return "everything";
  if (action === "install") return "downloaded";
  if (action === "download") return "available";
  return null;
}

export function SidebarUpdateArchitectureWarning() {
  return isElectron ? <SidebarUpdateArchitectureWarningContent /> : null;
}

function SidebarUpdateArchitectureWarningContent() {
  const messages = useMessages();
  const state = useDesktopUpdateState();
  const visible = shouldShowArm64IntelBuildWarning(state);
  const description =
    state && visible ? getArm64IntelBuildWarningDescription(state, messages) : null;

  if (!visible || !description) return null;

  return (
    <Alert variant="warning">
      <TriangleAlertIcon />
      <AlertTitle>
        <T>Intel build on Apple Silicon</T>
      </AlertTitle>
      <AlertDescription>{description}</AlertDescription>
    </Alert>
  );
}

const toastUpdateError: ReportLocalUpdateError = (title, description) => {
  toastManager.add(stackedThreadToast({ type: "error", title, description }));
};

export async function downloadLocalUpdate(
  bridge: DesktopBridge,
  {
    notifyDownloaded,
    reportError = toastUpdateError,
  }: { readonly notifyDownloaded: boolean; readonly reportError?: ReportLocalUpdateError },
): Promise<string | null> {
  try {
    const result = await bridge.downloadUpdate();
    if (result.completed && notifyDownloaded) {
      showDesktopUpdateDownloadedToast(bridge, result.state, await getMessages());
    }
    const actionError = getDesktopUpdateActionError(result);
    if (actionError)
      reportError((await getMessages())(msg("Could not download update")), actionError);
    return result.completed ? getDesktopUpdateDownloadedVersion(result.state) : null;
  } catch (error) {
    const m = await getMessages();
    reportError(
      m(msg("Could not start update download")),
      error instanceof Error ? error.message : m(msg("An unexpected error occurred.")),
    );
    return null;
  }
}

export async function installLocalUpdate(
  bridge: DesktopBridge,
  expectedVersion: string,
  reportError: ReportLocalUpdateError = toastUpdateError,
): Promise<boolean> {
  try {
    await desktopUpdateRestart.install(bridge, expectedVersion);
    return true;
  } catch (error) {
    const m = await getMessages();
    reportError(
      m(msg("Could not install update")),
      error instanceof Error ? error.message : m(msg("An unexpected error occurred.")),
    );
    return false;
  }
}

export async function confirmAndInstallLocalUpdate(
  bridge: DesktopBridge,
  state: DesktopUpdateState,
) {
  const version = state.downloadedVersion;
  if (!version) return;
  const m = await getMessages();
  try {
    const confirmed = await requestConfirmDialog(
      getDesktopUpdateInstallConfirmationMessage(state, m),
      {
        initialFocus: "confirm",
        details:
          state.releaseNotes.length > 0 ? (
            <section aria-label={m(msg("Update release notes"))} className="border-t pt-3">
              <SidebarUpdateReleaseNotes embedded shell={bridge} state={state} />
            </section>
          ) : null,
      },
    );
    if (!confirmed) return;
  } catch (error) {
    toastUpdateError(
      m(msg("Could not confirm update")),
      thrownErrorMessage(error, m) ?? m(msg("Update confirmation failed.")),
    );
    return;
  }
  await installLocalUpdate(bridge, version);
}

function ManualUpdateNotice({
  version,
  channel,
  releasesBehind,
}: {
  version: string;
  channel: DesktopUpdateState["channel"];
  releasesBehind: DesktopUpdateState["releasesBehind"];
}) {
  const gt = useGT();
  const messages = useMessages();
  const [dismissed, dismiss] = useLocalStorage(
    "supaterm:dismissed-manual-update",
    "",
    Schema.String,
  );
  const isRevealed = useIsDesktopUpdateRevealed(version);
  if (dismissed === version && !isRevealed) return null;
  const title = gt`Update ${{ version }} available`;
  const behindLabel =
    releasesBehind && getDesktopUpdateReleasesBehindLabel(releasesBehind, messages);
  return (
    <SidebarMenuItem data-sidebar-update="" className="shrink-0">
      <Popover
        open={isRevealed}
        onOpenChange={(open) => revealDesktopUpdate(open ? version : null)}
      >
        <PopoverTrigger
          openOnHover
          render={
            <Button
              variant="warning-outline"
              size="icon-sm-pill"
              aria-label={[gt`Manual update required`, behindLabel].filter(Boolean).join("\n")}
            />
          }
        >
          <CircleArrowUpIcon />
          {releasesBehind ? <ReleasesBehindBadge releasesBehind={releasesBehind} /> : null}
        </PopoverTrigger>
        <PopoverPopup side="top" align="end" width="md">
          <PopoverTitle>{title}</PopoverTitle>
          {behindLabel ? (
            <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">{behindLabel}</p>
          ) : null}
          <p className="mt-2 text-sm text-muted-foreground">{messages(manualUpdateGuidance)}</p>
          <div className="mt-3 flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                revealDesktopUpdate(null);
                dismiss(version);
              }}
            >
              <T>Dismiss</T>
            </Button>
            <Button
              size="sm"
              onClick={() => void ensureLocalApi().shell.openExternal(desktopDownloadPage(channel))}
            >
              <T>Open downloads</T>
            </Button>
          </div>
        </PopoverPopup>
      </Popover>
    </SidebarMenuItem>
  );
}

export function SidebarUpdatePill() {
  return <SidebarUpdateControl />;
}

function SidebarUpdateControl() {
  const messages = useMessages();
  const gt = useGT();
  const liveState = useDesktopUpdateState();
  // Update checks stay hidden: hold the last state that wasn't a check in progress.
  const [state, setState] = useState(liveState);
  if (liveState?.status !== "checking" && liveState !== state) setState(liveState);
  const isChecking = liveState?.status === "checking";
  const [isActionPending, setIsActionPending] = useState(false);
  const providerCheckFailed = useAtomValue(providerUpdateCheckFailedAtom);
  // Reopening the dialog can start a check while an earlier one still runs.
  const [runningDialogChecks, setRunningDialogChecks] = useState(0);
  const [isConfirmingEverything, setIsConfirmingEverything] = useState(false);
  const [releaseNotesPopoverHandle] = useState(() => PopoverCreateHandle());
  const suppressReleaseNotesFocusOpen = useRef(false);
  const releaseNotesPopupRef = useRef<HTMLDivElement>(null);
  const cardActionRef = useRef<HTMLButtonElement>(null);
  const releaseNotesTriggerId = useId();

  // The desktop updates this machine, whose policy the primary environment reports.
  const localUpdatesDenied = managedUpdatesDenial(usePrimaryManagedPolicy()) !== undefined;
  const action = state && !localUpdatesDenied ? resolveDesktopUpdateButtonAction(state) : "none";
  const isDownloading = state?.status === "downloading";
  const localUpdateVersion =
    state && action !== "none" ? getDesktopUpdateDownloadedVersion(state) : null;
  // A ready installer stays on the version the user confirmed. Only a download refreshes the feed.
  const everything = useUpdateEverything(
    localUpdateVersion,
    undefined,
    isConfirmingEverything && action === "download",
  );
  const checkProviderUpdates = useCheckProviderUpdates();
  // With nothing else to update, the button still opens the dialog that says why a server is behind.
  const showsRefusalOnly =
    everything.hasRefusedServer && !everything.hasUpdates && action === "none";
  const runsEverything = (everything.hasUpdates || showsRefusalOnly) && !isDownloading;
  // A local update alone still confirms through the dialog when it would leave servers behind.
  const confirmsEverything =
    runsEverything ||
    (localUpdateVersion !== null &&
      !isDownloading &&
      everything.rows.some((row) => row.skipped !== null));
  const run = useUpdateEverythingRun();
  const isRunningEverything = run !== null;
  const iconStatus = resolveSidebarUpdateIconStatus({
    action,
    showsEverything: runsEverything,
    run,
    isDownloading,
  });
  const releasesBehind =
    !isRunningEverything && (action !== "none" || isDownloading)
      ? state?.releasesBehind
      : undefined;
  const summary = runsEverything
    ? showsRefusalOnly
      ? gt`Update available`
      : everything.summary
    : state
      ? getDesktopUpdateButtonTooltip(state, messages)
      : gt`Update available`;
  const tooltip = releasesBehind
    ? `${summary}\n${getDesktopUpdateReleasesBehindLabel(releasesBehind, messages)}`
    : summary;
  const isInteractionDisabled =
    (!runsEverything && isDesktopUpdateButtonDisabled(state)) ||
    isChecking ||
    isActionPending ||
    isRunningEverything;
  const showReleaseNotesPopover =
    !isRunningEverything && iconStatus !== null && shouldUseSidebarUpdateReleaseNotesPopover(state);

  const isRevealed = useIsDesktopUpdateRevealed(
    state && state.status !== "manual" && !localUpdatesDenied
      ? getOfferedDesktopUpdateVersion(state)
      : null,
  );
  const showCard = showReleaseNotesPopover || isRevealed;

  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);
  const [releaseNotesTriggerFocusVisible, setReleaseNotesTriggerFocusVisible] = useState(false);
  // Release notes close when they stop applying, and open when they start
  // applying while the trigger already holds keyboard focus.
  const [releaseNotesShownBefore, setReleaseNotesShownBefore] = useState(showReleaseNotesPopover);
  if (releaseNotesShownBefore !== showReleaseNotesPopover) {
    setReleaseNotesShownBefore(showReleaseNotesPopover);
    setReleaseNotesOpen(showReleaseNotesPopover && releaseNotesTriggerFocusVisible);
  }

  const handleAction = async () => {
    const bridge = window.desktopBridge;
    if (isInteractionDisabled) return;
    revealDesktopUpdate(null);

    if (confirmsEverything) {
      // A screen reader's press can move focus to the dialog without Base UI closing the popover.
      setReleaseNotesOpen(false);
      setIsConfirmingEverything(true);
      // Machines that still cache an older latest version add their rows while the dialog is open.
      setRunningDialogChecks((count) => count + 1);
      // With no app update on offer, a newer build found now adds this app's row too.
      const appCheck =
        bridge && action === "none" && canCheckForUpdate(state)
          ? bridge.checkForUpdate()
          : undefined;
      void Promise.allSettled([appCheck, checkProviderUpdates({ quiet: true })]).then(() =>
        setRunningDialogChecks((count) => count - 1),
      );
      return;
    }

    if (!bridge || !state || action === "none") return;
    setIsActionPending(true);

    if (action === "download") {
      void downloadLocalUpdate(bridge, { notifyDownloaded: true }).finally(() =>
        setIsActionPending(false),
      );
      return;
    }

    if (action === "install") {
      setReleaseNotesOpen(false);
      void confirmAndInstallLocalUpdate(bridge, state).finally(() => setIsActionPending(false));
      return;
    }
  };

  const runEverything = async () => {
    if (!everything.hasUpdates && localUpdateVersion === null) return;
    const bridge = window.desktopBridge;
    setIsConfirmingEverything(false);
    setIsActionPending(true);
    const result = await settlePromise(() =>
      everything.run({
        ...(bridge && action === "download"
          ? {
              downloadLocal: (reportError) =>
                downloadLocalUpdate(bridge, { notifyDownloaded: false, reportError }),
            }
          : {}),
        ...(bridge && action !== "none"
          ? {
              installLocal: (reportError, version) =>
                installLocalUpdate(bridge, version, reportError),
            }
          : {}),
      }),
    );
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not update everything`,
          description: error instanceof Error ? error.message : gt`An unexpected error occurred.`,
        }),
      );
    }
    setIsActionPending(false);
  };

  const manualVersion =
    state?.status === "manual" && !localUpdatesDenied ? state.availableVersion : null;
  const confirmDialog = (
    <UpdateEverythingDialog
      open={isConfirmingEverything}
      onOpenChange={setIsConfirmingEverything}
      version={everything.version}
      serversOnly={localUpdateVersion === null}
      providerCount={everything.providerCount}
      rows={everything.rows}
      notes={[
        ...(manualVersion
          ? [gt`Update Supaterm to ${{ version: manualVersion }} manually on this machine.`]
          : []),
        ...(everything.uncheckedProvidersNote === null ? [] : [everything.uncheckedProvidersNote]),
      ]}
      releaseNotes={
        localUpdateVersion !== null && state && state.releaseNotes.length > 0 ? (
          <UpdateReleaseNotesDisclosure shell={window.desktopBridge} state={state} />
        ) : null
      }
      restarts={everything.restarts}
      checking={runningDialogChecks > 0}
      checkFailed={
        state?.status === "error" ||
        providerCheckFailed === "versions" ||
        everything.uncheckedProvidersNote !== null
      }
      onConfirm={() => void runEverything()}
    />
  );

  // The dialog stays mounted while the control comes and goes during a refresh.
  const renderControl = (): ReactNode => {
    if (iconStatus === null) return null;

    const statusIcon = (
      <DesktopUpdateStatusIcon
        downloadPercent={state?.downloadPercent ?? null}
        showMark={!releasesBehind}
        status={iconStatus}
      />
    );
    if (run !== null) {
      const local: UpdateRunLocalState =
        run.localVersion === null
          ? null
          : state?.status === "downloading"
            ? { status: "downloading", percent: state.downloadPercent }
            : { status: "waiting" };
      return (
        <SidebarMenuItem
          data-sidebar-update=""
          className="@container/sidebar-update flex min-w-8 flex-1"
        >
          <SidebarUpdateCapsule
            run={run}
            current={everything.machines}
            local={local}
            icon={statusIcon}
            {...(run.localVersion === null &&
            action === "install" &&
            localUpdateVersion !== null &&
            window.desktopBridge
              ? {
                  onRestart: async () => {
                    saveUpdateEverythingResult({
                      localVersion: localUpdateVersion,
                      updatedServers: 0,
                      updatedProviders: 0,
                      failures: [],
                      restarting: [],
                    });
                    if (!(await installLocalUpdate(window.desktopBridge!, localUpdateVersion))) {
                      clearSavedUpdateEverythingResult();
                    }
                  },
                }
              : {})}
          />
        </SidebarMenuItem>
      );
    }

    const updateButton = (
      <button
        type="button"
        aria-label={tooltip}
        aria-disabled={isInteractionDisabled || undefined}
        className={cn(
          "relative inline-flex size-8 items-center justify-center rounded-md text-sidebar-foreground outline-hidden ring-ring transition-colors focus-visible:ring-2 focus-visible:ring-inset",
          isInteractionDisabled
            ? "cursor-not-allowed"
            : "cursor-pointer hover:bg-sidebar-row-hover",
        )}
        onClick={handleAction}
        onBlur={() => {
          suppressReleaseNotesFocusOpen.current = false;
          setReleaseNotesTriggerFocusVisible(false);
        }}
        onFocus={(event) => {
          const focusVisible = event.currentTarget.matches(":focus-visible");
          setReleaseNotesTriggerFocusVisible(focusVisible);
          if (!showReleaseNotesPopover || !focusVisible) return;
          if (suppressReleaseNotesFocusOpen.current) {
            suppressReleaseNotesFocusOpen.current = false;
            return;
          }
          flushSync(() => releaseNotesPopoverHandle.open(releaseNotesTriggerId));
        }}
        onKeyDown={(event) => {
          if (!showReleaseNotesPopover) return;
          openSidebarUpdateReleaseNotesPopoverOnForwardTab(
            event,
            releaseNotesPopoverHandle,
            releaseNotesTriggerId,
          );
        }}
      >
        {statusIcon}
        {releasesBehind ? <ReleasesBehindBadge releasesBehind={releasesBehind} /> : null}
      </button>
    );

    return (
      <SidebarMenuItem data-sidebar-update="" className="shrink-0">
        <Popover
          handle={releaseNotesPopoverHandle}
          open={(releaseNotesOpen && showReleaseNotesPopover) || isRevealed}
          triggerId={releaseNotesTriggerId}
          onOpenChange={(open, details) => {
            if (open && !showReleaseNotesPopover) {
              details.cancel();
              return;
            }
            handleSidebarUpdateReleaseNotesPopoverOpenChange(open, details);
            if (details.isCanceled) return;
            setReleaseNotesOpen(open);
            if (!open) revealDesktopUpdate(null);
          }}
        >
          <Tooltip disabled={showCard}>
            <TooltipTrigger
              id={releaseNotesTriggerId}
              render={
                <PopoverTrigger
                  {...(!showCard
                    ? {
                        "aria-controls": undefined,
                        "aria-expanded": undefined,
                        "aria-haspopup": undefined,
                      }
                    : {})}
                  closeDelay={150}
                  handle={releaseNotesPopoverHandle}
                  id={releaseNotesTriggerId}
                  openOnHover={showReleaseNotesPopover}
                  render={updateButton}
                />
              }
            />
            {!showCard ? (
              <TooltipPopup align="center" side="top" variant="glass">
                <span className="whitespace-pre-line">{tooltip}</span>
              </TooltipPopup>
            ) : null}
          </Tooltip>
          {showCard && state ? (
            <PopoverPopup
              align="center"
              aria-label={gt`Update release notes`}
              initialFocus={isRevealed ? cardActionRef : false}
              onKeyDownCapture={(event) => {
                if (
                  event.key === "Escape" &&
                  releaseNotesPopupRef.current?.contains(document.activeElement)
                ) {
                  suppressReleaseNotesFocusOpen.current = true;
                }
              }}
              ref={releaseNotesPopupRef}
              side="top"
              tooltipStyle
            >
              <SidebarUpdateReleaseNotes
                shell={window.desktopBridge}
                state={state}
                footer={
                  isRevealed && action !== "none" ? (
                    <Button
                      ref={cardActionRef}
                      size="xs"
                      disabled={isInteractionDisabled}
                      onClick={() => {
                        suppressReleaseNotesFocusOpen.current = true;
                        void handleAction();
                      }}
                    >
                      {confirmsEverything
                        ? gt`Update`
                        : action === "install"
                          ? gt`Install`
                          : gt`Download`}
                    </Button>
                  ) : null
                }
              />
            </PopoverPopup>
          ) : null}
        </Popover>
      </SidebarMenuItem>
    );
  };

  return (
    <>
      {manualVersion && state && !run ? (
        <ManualUpdateNotice
          version={manualVersion}
          channel={state.channel}
          releasesBehind={state.releasesBehind}
        />
      ) : null}
      {renderControl()}
      {confirmDialog}
    </>
  );
}
