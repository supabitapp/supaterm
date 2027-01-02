import { isLinkedThreadWorking, linkedThreadFailure } from "@supaterm/client-runtime/linked-thread";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { ArrowLeftIcon, ArrowUpRightIcon, EyeIcon, PlugIcon, XIcon } from "@supaterm/icons";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { type LinkedThreadSurface, linkedThreadTitle } from "../../linkedThreadSurface";
import { useRightPanelStore } from "../../rightPanelStore";
import { useEnvironmentLabel } from "../../state/environments";
import {
  linkedThreadItemSource,
  useConnectLinkedEnvironment,
  useLinkedThreadView,
} from "../../state/linkedThreadView";
import { textDirection } from "../../textDirection";
import { threadRouteLocation } from "../../threadRoutes";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ComposerSurface } from "./ComposerSurface";
import type { MessagesTimelineHistoryControls } from "./MessagesTimeline";
import {
  ReadOnlyComposerBar,
  ReadOnlyComposerLead,
  ReadOnlyComposerStatus,
} from "./ReadOnlyComposerBar";
import { ReadOnlyThreadTimeline } from "./ReadOnlyThreadTimeline";
import { toastManager } from "../ui/toast";
import { T, useGT, Var, useMessages } from "gt-react";

/**
 * Stands where a composer would: the thread takes no messages from here. `action` is the one way
 * forward it offers, and `notice` what came of it.
 */
function LinkedThreadComposer(props: {
  /** The linked environment the thread is on. */
  readonly label: string;
  /** The environment that reads it. */
  readonly via: string;
  readonly working: boolean;
  readonly action?: ReactNode;
  readonly notice?: ReactNode;
}) {
  const { label, via } = props;
  const gt = useGT();
  return (
    <div className="chat-composer-lane flex shrink-0 flex-col gap-1 pt-1.5 pb-4 sm:pt-2 sm:pb-5">
      {props.notice}
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <div className="relative z-10">
            <ReadOnlyComposerBar actions={props.action}>
              <ReadOnlyComposerLead>
                <EyeIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate font-medium text-foreground">
                  <T>Read-only</T>
                </span>
              </ReadOnlyComposerLead>
              <ReadOnlyComposerStatus role="status">
                {props.working
                  ? gt`On ${{ label }} via ${{ via }} · Working`
                  : gt`On ${{ label }} via ${{ via }}`}
              </ReadOnlyComposerStatus>
            </ReadOnlyComposerBar>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  );
}

const autoConnectTried = new Set<string>();

const NO_ATTACHMENT_URLS: ReadonlyMap<string, string> = new Map();
const noAttachmentUrls = () => NO_ATTACHMENT_URLS;
const ignore = () => {};

/**
 * A linked environment's thread, streamed through the environment this client is connected to
 * and drawn by the timeline every thread uses. The client never connects to the linked one, so
 * the view only reads: what would need that connection is absent. Key it by its surface id.
 */
export function LinkedThread(props: {
  /** The thread whose panel shows it as a tab, or null on the main screen. */
  readonly panelRef: ScopedThreadRef | null;
  readonly surface: LinkedThreadSurface;
  /** Whether it is showing; the stream runs only while it is. */
  readonly visible: boolean;
  /** What sits above the timeline. */
  readonly renderHeader?: (title: string) => ReactNode;
}) {
  const messages = useMessages();
  const gt = useGT();
  const { surface, panelRef } = props;
  const via = useEnvironmentLabel(surface.viaEnvironmentId) ?? "this environment";
  const { view, syncing, error, retry } = useLinkedThreadView(panelRef, surface, props.visible);
  const [turnItemSource] = useState(() => linkedThreadItemSource(surface));
  const label = surface.label;
  const projection = view?.thread.projection ?? null;
  const connection = useConnectLinkedEnvironment(panelRef, surface);
  const connectState = connection.state;
  const connecting = connectState.phase === "connecting";
  const autoConnect = useEffectEvent(() => void connection.connect({ unasked: true }));
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- pairing starts a network exchange with another machine, once when a moved thread opens
  useEffect(() => {
    if (surface.autoConnect !== true || autoConnectTried.has(surface.environmentId)) return;
    autoConnectTried.add(surface.environmentId);
    autoConnect();
  }, [surface.autoConnect, surface.environmentId]);
  const connect = async () => {
    const outcome = await connection.connect();
    if (outcome.type === "connected") {
      toastManager.add({
        type: "success",
        title: gt`Connected to ${{ label }}`,
        description: gt`This device is paired with it and can use its threads.`,
      });
    }
  };
  const connectNotice =
    connectState.phase === "connecting" ? (
      <Alert variant="info">
        <PlugIcon />
        <AlertTitle>{gt`Connecting to ${{ label }}…`}</AlertTitle>
      </Alert>
    ) : connectState.phase === "unreachable" ? (
      <Alert role="status">
        <PlugIcon />
        <AlertTitle>
          {gt`${{ label: connectState.label }} is not reachable from this device`}
        </AlertTitle>
        <AlertDescription>
          {gt`Join a network it is on, such as its Tailscale network, and try again. You can keep reading here.`}
        </AlertDescription>
      </Alert>
    ) : connectState.phase === "manual" ? (
      <Alert variant="info">
        <PlugIcon />
        <AlertTitle>{gt`${{ label: connectState.prefill.label }} needs a pairing code`}</AlertTitle>
        <AlertDescription>
          {gt`Create one on it, then add it to this device as an environment.`}
        </AlertDescription>
        <AlertAction>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => connection.addWithCode(connectState.prefill)}
          >
            <T>Enter code</T>
          </Button>
        </AlertAction>
      </Alert>
    ) : null;
  const connectAction = (
    <Button size="sm" variant="outline" disabled={connecting} onClick={() => void connect()}>
      <PlugIcon aria-hidden />
      <span className="@max-[320px]/composer-surface:sr-only">
        <T>Connect to interact</T>
      </span>
    </Button>
  );
  const failure = error === null ? null : linkedThreadFailure(error, { via, label }, messages);
  const stale = projection !== null;
  const reconnecting = failure?.reconnecting;
  const readNotice =
    failure === null ? null : (
      <Alert
        variant={reconnecting ? "default" : stale ? "warning" : "error"}
        role={reconnecting ? "status" : "alert"}
      >
        <AlertTitle>{failure.title}</AlertTitle>
        {failure.detail || stale ? (
          <AlertDescription>
            {failure.detail} {stale ? <T>Showing what was read before.</T> : null}
          </AlertDescription>
        ) : null}
        {failure.retryable ? (
          <AlertAction>
            <Button size="sm" variant="outline" onClick={retry}>
              <T>Try again</T>
            </Button>
          </AlertAction>
        ) : null}
      </Alert>
    );
  // A file or visual lives on the linked environment, which this client has no way to ask.
  const renderHtmlRender = useStableCallback(() => (
    <p className="chat-content-lane text-xs text-muted-foreground">
      {gt`Open this thread on ${{ label }} to see this visual.`}
    </p>
  ));
  const working = isLinkedThreadWorking(projection, failure);
  const historyControls: MessagesTimelineHistoryControls | undefined =
    view === null || view.thread.historyCursor === null
      ? undefined
      : {
          historyCursor: view.thread.historyCursor,
          hasMoreHistory: true,
          loading: view.history.loading,
          error: view.history.failed ? gt`Could not load earlier turns. Try again.` : null,
          onLoadEarlier: view.loadEarlier,
        };
  return (
    // `data-chat-canvas` gives the timeline the side gutters it has in a thread's own chat.
    <div
      data-chat-canvas
      className="flex h-full min-h-0 flex-col [--chat-lane-inset-end:0px] [--chat-lane-inset-start:0px] [--chat-timeline-gutter:0px]"
    >
      {props.renderHeader?.(
        linkedThreadTitle(
          { title: projection?.thread.title || surface.title },
          gt`Thread on ${{ label }}`,
        ),
      )}
      {projection === null ? (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {readNotice ?? (
              <p className="text-sm text-muted-foreground">
                <T>
                  Reading from <Var>{label}</Var>…
                </T>
              </p>
            )}
          </div>
          <LinkedThreadComposer
            label={label}
            via={via}
            working={false}
            notice={connectNotice}
            action={connectAction}
          />
        </>
      ) : (
        <ReadOnlyThreadTimeline
          // No ":" so the timeline finds no environment thread behind the key.
          threadKey={`linked-${encodeURIComponent(surface.id)}`}
          projection={projection}
          syncing={syncing}
          stale={failure !== null}
          historyControls={historyControls}
          turnItemSource={turnItemSource}
          attachmentUrls={noAttachmentUrls}
          onImageExpand={ignore}
          onFileOpen={ignore}
          renderHtmlRender={renderHtmlRender}
        >
          {() => (
            <>
              {readNotice && <div className="shrink-0 px-3 pb-2">{readNotice}</div>}
              <LinkedThreadComposer
                label={label}
                via={via}
                working={working}
                notice={connectNotice}
                action={connectAction}
              />
            </>
          )}
        </ReadOnlyThreadTimeline>
      )}
    </div>
  );
}

function LinkedThreadPaneHeader(props: {
  readonly title: string;
  readonly label: string;
  readonly onBackToSubagents?: (() => void) | undefined;
  readonly onOpenInMainView: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  return (
    <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border/60 pr-1.5 pl-2">
      {props.onBackToSubagents ? (
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Back to subagents`}
              onClick={props.onBackToSubagents}
            >
              <ArrowLeftIcon />
            </Button>
          }
          label={gt`Back to subagents`}
          side="bottom"
        />
      ) : null}
      <h2
        className="min-w-0 flex-1 truncate text-xs font-medium text-foreground"
        dir={textDirection(props.title)}
      >
        {props.title}
      </h2>
      <span className="shrink-0 text-2xs text-muted-foreground">
        <T>
          on <Var>{props.label}</Var>
        </T>
      </span>
      <SharedTooltipTrigger
        render={
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={gt`Open in main view`}
            onClick={props.onOpenInMainView}
          >
            <ArrowUpRightIcon />
          </Button>
        }
        label={gt`Open in main view`}
        side="bottom"
      />
      <Button variant="ghost-muted" size="icon-xs" aria-label={gt`Close`} onClick={props.onClose}>
        <XIcon />
      </Button>
    </div>
  );
}

/** A linked environment's thread as a right panel tab. Key it by its surface id. */
export function LinkedThreadPane(props: {
  /** The thread whose panel shows the tab. */
  readonly panelRef: ScopedThreadRef;
  readonly surface: LinkedThreadSurface;
  /** Whether the tab is showing. */
  readonly visible: boolean;
  readonly onBackToSubagents?: (() => void) | undefined;
  readonly onClose: () => void;
}) {
  const navigate = useNavigate();
  const { panelRef, surface } = props;
  const openInMainView = () => {
    useRightPanelStore.getState().closeSurface(panelRef, surface.id);
    void navigate(threadRouteLocation({ kind: "linked", target: surface }));
  };
  return (
    <LinkedThread
      panelRef={panelRef}
      surface={surface}
      visible={props.visible}
      renderHeader={(title) => (
        <LinkedThreadPaneHeader
          title={title}
          label={surface.label}
          onBackToSubagents={props.onBackToSubagents}
          onOpenInMainView={openInMainView}
          onClose={props.onClose}
        />
      )}
    />
  );
}
