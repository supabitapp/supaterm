import { composerPreviewText } from "@supaterm/shared/composerPreview";
import { APP_DISPLAY_NAME, WEBSITE_URL } from "~/branding";
import { useBroadcastModeEnabled } from "~/hooks/useBroadcastMode";
import { GuestMessageId, type RunId, type RuntimeRequestId } from "@supaterm/contracts/baseSchemas";
import {
  GUEST_MESSAGE_MAX_LENGTH,
  GUEST_HISTORY_ROUTE,
  GUEST_ROUTE_PREFIX,
  parseGuestLink,
} from "@supaterm/contracts/guestShare";
import type { GuestShareView, GuestThreadModel } from "@supaterm/contracts/guestStream";
import {
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ThreadProjection,
  OrchestrationV2ThreadHistoryPage,
} from "@supaterm/contracts/orchestrationV2";
import type { ProviderApprovalDecision } from "@supaterm/contracts/providerPolicy";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { formatAttachmentSize } from "@supaterm/client-runtime/state/attachments";
import {
  EMPTY_EARLIER_HISTORY_CONTINUATION_BUDGET,
  nextEarlierHistoryContinuationBudget,
} from "@supaterm/client-runtime/state/thread-history-merge";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import {
  ArrowUpIcon,
  FolderIcon,
  GitBranchIcon,
  MonitorIcon,
  PaperclipIcon,
  SquareIcon,
  XIcon,
} from "@supaterm/icons";
import {
  useEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { getMessages, msg, T, useGT, useLocale, useMessages } from "gt-react";

import { useDeadlinePassed } from "~/hooks/useDeadline";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { cn, randomUUID } from "~/lib/utils";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { ComposerControl, ComposerControlIcon } from "../chat/ComposerControl";
import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";
import { GuestMessageAttachments } from "../chat/GuestMessageAttachments";
import { PierreEntryIcon } from "../chat/PierreEntryIcon";
import {
  GuestMessageName,
  guestBubbleClassName,
  OwnGuestMessagesContext,
} from "../chat/guestMessageStyle";
import type { MessagesTimelineHistoryControls } from "../chat/MessagesTimeline";
import { ReadOnlyThreadTimeline } from "../chat/ReadOnlyThreadTimeline";
import { OwnerMessageAuthorContext } from "../chat/TimelineRowParts";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { getDisplayModelName, getTriggerDisplayModelName } from "../chat/providerIconUtils";
import type { TimelineRow } from "../chat/timelineRowContext";
import { flushSync } from "react-dom";
import { ComposerCommandMenu, composerSuggestionOptionId } from "../chat/ComposerCommandMenu";
import { DeferredComposerCommandMenuLayer } from "../chat/ComposerCommandMenuLayer";
import { GuestAlerts, useGuestTabTitle } from "./GuestAlerts";
import { useGuestSkillMenu } from "./useGuestSkillMenu";
import { GuestHtmlRender } from "./GuestHtmlRender";
import {
  followGuestEvents,
  type GuestConnection,
  type GuestFollowStatus,
  openGuestConnection,
} from "./guestConnection";
import { createGuestFiles, type GuestFileUrls } from "./guestFiles";
import { guestRefusal, postGuest, postGuestRoute } from "./guestHttp";
import { GuestQuestionCard } from "./GuestQuestionCard";
import { AppIcon, BootCard } from "../BootCard";
import { Button, InlineButton } from "../ui/button";
import {
  applyGuestStreamEvent,
  createGuestRequestsProjector,
  formatGuestExpiry,
  guestAttachmentPath,
  guestMediaPath,
  createGuestAttachmentUrls,
  guestFilesProblem,
  initialGuestStreamState,
  NO_GUEST_REQUESTS,
  parseGuestStreamEvent,
  queuedGuestMessages,
  type QueuedGuestMessage,
} from "./guestStream.logic";
import { guestTurnItemSource } from "./guestTurnItemSource";

/**
 * A send that got no answer. It keeps its id, over a reload too, so sending the same draft again
 * cannot run it twice.
 */
const UnansweredSend = Schema.fromJsonString(
  Schema.Struct({ id: Schema.String, text: Schema.String }),
);
const decodeUnansweredSend = Schema.decodeUnknownOption(UnansweredSend);
const encodeUnansweredSend = Schema.encodeSync(UnansweredSend);

/** This device's own messages, so the page can say "You" for them. A reload keeps them. */
const SENT_KEY = "supaterm:guest-sent";
const SENT_LIMIT = 100;
const decodeSentIds = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(GuestMessageId)),
);

function readSentIds(): ReadonlySet<GuestMessageId> {
  return new Set(Option.getOrElse(decodeSentIds(sessionStorage.getItem(SENT_KEY)), () => []));
}

const decodeHistoryPage = Schema.decodeUnknownOption(
  Schema.toCodecJson(OrchestrationV2ThreadHistoryPage),
);

/** Resolves to the page, or to a message the guest can read. */
async function fetchGuestHistoryPage(
  connection: GuestConnection,
  cursor: string,
): Promise<OrchestrationV2ThreadHistoryPage | string> {
  const m = await getMessages();
  const failed = m(msg("Could not load earlier turns. Try again."));
  try {
    const response = await connection.request(
      `${GUEST_HISTORY_ROUTE}?cursor=${encodeURIComponent(cursor)}`,
    );
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) return guestRefusal(json, failed);
    return Option.getOrElse(decodeHistoryPage(json), () => failed);
  } catch {
    return m(msg("Could not reach your computer."));
  }
}

/** Same column as the owner's timeline, so both views wrap text at the same width. */
const LANE = "chat-content-lane px-4";

const STREAM_PATH = `${GUEST_ROUTE_PREFIX}/stream`;

/** The page a guest link opens. The link stays in the address bar, so it can be passed on. */
export function GuestPage() {
  const gt = useGT();
  const [connection] = useState(() => {
    const link = parseGuestLink(window.location.hash);
    return link === null ? null : openGuestConnection(link);
  });
  // Pasting another guest link into this tab changes only the fragment, which does not reload.
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- hashchange listener reloads the page when another guest link is pasted into this tab
  useEffect(() => {
    const onHashChange = () => window.location.reload();
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      {connection === null ? (
        <Notice
          state="dead"
          title={gt`This link is not complete`}
          detail={gt`Copy the whole link and open it again.`}
        />
      ) : (
        <GuestSession connection={connection} />
      )}
    </div>
  );
}

/** The shared thread, read over `connection`. */
export function GuestSession({ connection }: { readonly connection: GuestConnection }) {
  const m = useMessages();
  const gt = useGT();
  const [stream, dispatch] = useReducer(applyGuestStreamEvent, initialGuestStreamState);
  const [status, setStatus] = useState<GuestFollowStatus | "connecting">("connecting");

  const [historyLoad, setHistoryLoad] = useState<{
    readonly cursor: string;
    readonly error: string | null;
  } | null>(null);
  const snapshotGenRef = useRef(0);
  const historyCursor = stream.historyCursor;
  // A load for an older cursor is stale: a page or a reconnect snapshot moved the cursor on.
  const currentLoad = historyLoad?.cursor === historyCursor ? historyLoad : null;
  const loadingHistory = currentLoad !== null && currentLoad.error === null;
  const historyError = currentLoad?.error ?? null;
  const loadEarlier = async () => {
    if (historyCursor === null || loadingHistory) return;
    const startGen = snapshotGenRef.current;
    let cursor = historyCursor;
    let continuationBudget = EMPTY_EARLIER_HISTORY_CONTINUATION_BUDGET;
    while (true) {
      const request = { cursor, error: null };
      setHistoryLoad(request);
      const result = await fetchGuestHistoryPage(connection, cursor);
      if (snapshotGenRef.current !== startGen) return;
      if (typeof result === "string") {
        setHistoryLoad((current) =>
          current === request ? { ...request, error: result } : current,
        );
        return;
      }
      if (result.hasMoreHistory && result.nextCursor === cursor) {
        const error = m(msg("Could not load earlier turns. Try again."));
        setHistoryLoad((current) => (current === request ? { ...request, error } : current));
        return;
      }
      dispatch({ type: "history-page", cursor, page: result });
      const nextBudget = nextEarlierHistoryContinuationBudget(result, continuationBudget);
      if (nextBudget === null || result.nextCursor === null) {
        setHistoryLoad((current) => (current === request ? null : current));
        return;
      }
      continuationBudget = nextBudget;
      cursor = result.nextCursor;
    }
  };
  const onLoadEarlier = useStableCallback(() => void loadEarlier());
  const historyControls: MessagesTimelineHistoryControls | undefined =
    historyCursor === null
      ? undefined
      : {
          historyCursor,
          hasMoreHistory: true,
          loading: loadingHistory,
          error: historyError,
          onLoadEarlier,
        };

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- follows the thread's event stream and stops on cleanup
  useEffect(() => {
    const stop = followGuestEvents(connection, STREAM_PATH, {
      data: (data) => {
        const event = parseGuestStreamEvent(data);
        if (event === null) return;
        if (event.type === "thread" && event.item.kind === "snapshot") {
          snapshotGenRef.current += 1;
          setHistoryLoad(null);
        }
        dispatch(event);
        if (event.type === "ended") stop();
      },
      status: setStatus,
    });
    return () => {
      snapshotGenRef.current += 1;
      stop();
    };
  }, [connection]);

  if (stream.ended || status === "refused") {
    return (
      <Notice
        state="dead"
        title={gt`This link has ended`}
        detail={gt`It expired or was turned off. Create a new link from the thread.`}
      />
    );
  }
  if (stream.view !== null && stream.projection !== null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col transition-opacity duration-200 ease-out starting:opacity-0">
        <GuestThread
          connection={connection}
          view={stream.view}
          projection={stream.projection}
          reconnecting={status === "lost"}
          historyControls={historyControls}
        />
      </div>
    );
  }
  if (status === "lost") {
    return (
      <Notice
        state="unreachable"
        title={gt`Can't reach your computer`}
        detail={gt`It may be asleep or offline, or the link may have ended. This page keeps trying.`}
      />
    );
  }
  return <Notice state="connecting" title={gt`Connecting…`} />;
}

const NOTICE_BOLT = { connecting: "striking", unreachable: "lit", dead: "unlit" } as const;

function Notice({
  state,
  title,
  detail,
}: {
  readonly state: keyof typeof NOTICE_BOLT;
  readonly title: string;
  readonly detail?: string;
}) {
  return (
    <main className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto scrollbar-gutter-both">
      <BootCard bolt={NOTICE_BOLT[state]}>
        <div role="status">
          <div
            key={title}
            className={cn(
              "flex flex-col gap-1 transition-opacity duration-200 ease-out",
              // share.html already shows this text.
              state !== "connecting" && "starting:opacity-0",
            )}
          >
            <h1 className="text-sm font-medium text-balance">{title}</h1>
            {detail ? <p className="text-xs text-balance text-muted-foreground">{detail}</p> : null}
          </div>
        </div>
        {state === "dead" ? (
          <div className="mt-3">
            <GetSupatermLink />
          </div>
        ) : null}
      </BootCard>
    </main>
  );
}

function GetSupatermLink() {
  return (
    <Button
      size="xs"
      variant="outline"
      render={<a href={`${WEBSITE_URL}/download`} target="_blank" rel="noopener noreferrer" />}
    >
      <T>Get Supaterm</T>
    </Button>
  );
}

/**
 * The guest's answers to approvals by request: null once sent, or why the host refused the last
 * one. A sent answer stays until the stream resolves its request.
 */
const NO_APPROVAL_ANSWERS: ReadonlyMap<RuntimeRequestId, string | null> = new Map();

/**
 * The owner's timeline, live and read-only. A link that lets its guests send adds the composer,
 * Stop and the requests a guest may answer.
 */
function GuestThread({
  connection,
  view,
  projection,
  reconnecting,
  historyControls,
}: {
  readonly connection: GuestConnection;
  readonly view: GuestShareView;
  readonly projection: OrchestrationV2ThreadProjection;
  readonly reconnecting: boolean;
  readonly historyControls: MessagesTimelineHistoryControls | undefined;
}) {
  const { shareId, title, expiresAt, model } = view;
  const canSend = view.access === "send";
  const m = useMessages();
  const locale = useLocale();
  const [projectRequests] = useState(createGuestRequestsProjector);
  const [approvalAnswers, setApprovalAnswers] = useState(NO_APPROVAL_ANSWERS);
  const respondToApproval = useStableCallback(
    async (requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => {
      if (decision !== "accept" && decision !== "decline") return;
      const answered = (outcome: string | null) =>
        setApprovalAnswers((current) => new Map(current).set(requestId, outcome));
      answered(null);
      const failure = await postGuest(connection, "respond", {
        requestId,
        decision,
      });
      if (failure !== null) answered(failure);
    },
  );
  const gt = useGT();
  const broadcasting = useBroadcastModeEnabled();
  const [files] = useState(() => createGuestFiles(connection));
  const fileUrls = useSyncExternalStore(files.subscribe, files.getSnapshot);
  const [projectAttachmentUrls] = useState(createGuestAttachmentUrls);
  const attachmentUrls = (items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>) =>
    projectAttachmentUrls(items, fileUrls);
  // Expanded rows read detail and command output through the connection.
  const [turnItemSource] = useState(() => guestTurnItemSource(connection));
  const openFile = useStableCallback(
    (file: { readonly id: string; readonly name: string }) =>
      void files.save(guestAttachmentPath(file.id), file.name),
  );
  const hostImageUrl = (path: string, itemId: string) => fileUrls.url(guestMediaPath(itemId, path));
  const [sentIds, setSentIds] = useState(readSentIds);
  const onSent = (id: GuestMessageId) => {
    const next = new Set([...sentIds, id].slice(-SENT_LIMIT));
    setSentIds(next);
    sessionStorage.setItem(SENT_KEY, JSON.stringify([...next]));
  };
  const renderHtmlRender = useStableCallback(
    (row: Extract<TimelineRow, { kind: "html-render" }>) => (
      <GuestHtmlRender connection={connection} itemId={row.id} reference={row.htmlRender} />
    ),
  );
  const requests = canSend ? projectRequests(projection, locale, m) : NO_GUEST_REQUESTS;
  const { question } = requests;
  const waiting = [
    ...requests.approvals.map((approval) => approval.requestId),
    ...(question === null ? [] : [question.requestId]),
  ];
  const tabTitle = broadcasting ? APP_DISPLAY_NAME : title;
  useGuestTabTitle(tabTitle, waiting.length);
  const approvals = canSend
    ? { pending: requests.approvals, answers: approvalAnswers, onRespond: respondToApproval }
    : undefined;
  return (
    <OwnerMessageAuthorContext
      value={gt({
        context: "author of messages sent from Supaterm, on the page a thread link opens",
      })`From the app`}
    >
      <header className="flex shrink-0 flex-col gap-0.5 border-b border-border px-4 py-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <AppIcon unlit={reconnecting} className="size-5" />
          <h1
            className="min-w-0 flex-1 truncate text-sm font-medium text-foreground"
            dir={textDirection(title)}
          >
            {title}
          </h1>
          {canSend ? (
            <GuestAlerts title={tabTitle} waiting={waiting} />
          ) : (
            <span className="shrink-0">{gt`View only`}</span>
          )}
          <GetSupatermLink />
        </div>
        <div className="flex items-center justify-between gap-4">
          <GuestThreadLocation view={view} branch={projection.thread.branch} />
          <p className="ms-auto shrink-0 tabular-nums" role={reconnecting ? "status" : undefined}>
            {reconnecting ? gt`Reconnecting…` : <ExpiryLabel expiresAt={expiresAt} />}
          </p>
        </div>
      </header>
      <main className="flex min-h-0 flex-1 flex-col">
        <OwnGuestMessagesContext value={sentIds}>
          <ReadOnlyThreadTimeline
            // No ":" so the timeline finds no environment thread behind the key.
            threadKey={`guest-${shareId}`}
            projection={projection}
            historyControls={historyControls}
            workspaceRoot={view.workspaceRoot}
            turnItemSource={turnItemSource}
            attachmentUrls={attachmentUrls}
            onImageExpand={openExpandedImage}
            onFileOpen={openFile}
            hostImageUrl={hostImageUrl}
            renderHtmlRender={renderHtmlRender}
            approvals={approvals}
            renderFooter={(items) => {
              const queued = queuedGuestMessages(projection, items);
              return queued.length === 0 ? null : (
                <ol className="chat-content-lane flex flex-col gap-4 pb-4">
                  {queued.map((message) => (
                    <li key={message.id}>
                      <QueuedMessage
                        files={fileUrls}
                        message={message}
                        onFileOpen={openFile}
                        {...(canSend && view.canCancel === true && sentIds.has(message.id)
                          ? {
                              onCancel: () =>
                                postGuest(connection, "cancel", { messageId: message.id }),
                            }
                          : {})}
                      />
                    </li>
                  ))}
                </ol>
              );
            }}
          >
            {({ scrollToEnd, activeRunId }) =>
              canSend ? (
                <div className={cn(LANE, "shrink-0 pb-4")}>
                  {question === null ? null : (
                    <GuestQuestionCard
                      key={question.requestId}
                      request={question}
                      onHold={async () =>
                        (await postGuest(connection, "hold", {
                          requestId: question.requestId,
                        })) === null
                      }
                      onSubmit={(answers) =>
                        postGuest(connection, "respond", {
                          requestId: question.requestId,
                          answers,
                        })
                      }
                    />
                  )}
                  <GuestComposer
                    connection={connection}
                    model={model}
                    stopRunId={activeRunId}
                    onSent={(id) => {
                      onSent(id);
                      scrollToEnd();
                    }}
                  />
                </div>
              ) : null
            }
          </ReadOnlyThreadTimeline>
        </OwnGuestMessagesContext>
      </main>
    </OwnerMessageAuthorContext>
  );
}

/** Short on room, the branch gives way first: it runs longest and still reads when cut. */
function GuestThreadLocation({
  view: { projectName, machineName },
  branch,
}: {
  readonly view: GuestShareView;
  readonly branch: string | null;
}) {
  const gt = useGT();
  const places = [
    {
      key: "project",
      label: gt`Project`,
      name: projectName,
      icon: FolderIcon,
      width: "shrink-0 max-w-2/5",
    },
    { key: "branch", label: gt`Branch`, name: branch, icon: GitBranchIcon, width: "shrink" },
    {
      key: "machine",
      label: gt`Machine`,
      name: machineName,
      icon: MonitorIcon,
      width: "shrink-0 max-w-1/3",
    },
  ].filter((place) => place.name);
  if (places.length === 0) return null;
  return (
    <ul className="flex min-w-0 flex-1 items-center gap-3">
      {places.map(({ key, label, name, icon: Icon, width }) => (
        <li key={key} className={cn("flex min-w-0 items-center gap-1", width)}>
          <Icon aria-hidden className="size-3 shrink-0" />
          <span className="sr-only">{label}</span>
          <span className="truncate">{name}</span>
        </li>
      ))}
    </ul>
  );
}

function ExpiryLabel({ expiresAt }: { readonly expiresAt: string }) {
  const expired = useDeadlinePassed(Date.parse(expiresAt));
  const nowMinute = useNowMinute();
  const m = useMessages();
  return (
    <>
      {expired ? m(msg("Expired")) : formatGuestExpiry(expiresAt, Date.parse(`${nowMinute}Z`), m)}
    </>
  );
}

const BUBBLE =
  "flex min-w-0 max-w-[80%] flex-col gap-2 rounded-2xl p-3 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]";

const openInNewTab = (url: string) => window.open(url, "_blank", "noopener,noreferrer");
/** Guests have no image viewer; the browser shows the picture in its own tab. */
const openExpandedImage = (preview: ExpandedImagePreview) => {
  const src = preview.images[preview.index]?.src;
  if (src) openInNewTab(src);
};

/** A guest's message that waits behind running work. */
function QueuedMessage({
  files,
  message,
  onFileOpen,
  onCancel,
}: {
  readonly files: GuestFileUrls;
  readonly message: QueuedGuestMessage;
  readonly onFileOpen: (file: { readonly id: string; readonly name: string }) => void;
  /** Set for this device's own messages. Resolves to why the host refused, or null. */
  readonly onCancel?: () => Promise<string | null>;
}) {
  const gt = useGT();
  const [canceling, setCanceling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = (attachment: { readonly id: string }) =>
    files.url(guestAttachmentPath(attachment.id));
  return (
    <div className="flex flex-col items-end gap-1">
      <GuestMessageName id={message.id} />
      <div className={cn(BUBBLE, guestBubbleClassName(true), "text-message-foreground")}>
        <GuestMessageAttachments
          attachments={message.attachments}
          imageUrl={url}
          onOpenImage={(attachment) => {
            const src = url(attachment);
            if (src !== undefined) openInNewTab(src);
          }}
          onOpenFile={onFileOpen}
        />
        {message.text ? <span>{composerPreviewText(message.text)}</span> : null}
      </div>
      <div className="me-1 flex items-center gap-2 text-2xs text-muted-foreground">
        {error === null ? (
          <T>Queued</T>
        ) : (
          <span role="alert" className="text-destructive">
            {error}
          </span>
        )}
        {onCancel === undefined ? null : (
          <InlineButton
            tone="muted"
            touchTarget="padded"
            disabled={canceling}
            aria-label={gt`Cancel this message`}
            onClick={async () => {
              setCanceling(true);
              setError(null);
              const failure = await onCancel();
              // Done, the message leaves with the stream's next event.
              if (failure === null) return;
              setCanceling(false);
              setError(failure);
            }}
          >
            <T>Cancel</T>
          </InlineButton>
        )}
      </div>
    </div>
  );
}

/** The thread's model, labeled as the owner's composer labels it, with no way to change it. */
function GuestModelLabel({ model }: { readonly model: GuestThreadModel }) {
  const label = getTriggerDisplayModelName({ slug: model.name, ...model }, model.driver);
  const fullLabel = getDisplayModelName({ slug: model.name, ...model });
  const gt = useGT();
  return (
    <ComposerControl
      render={<span />}
      aria-label={gt`Model: ${{ model: fullLabel }}`}
      className="pointer-events-none min-w-0 shrink"
    >
      {model.driver === null ? null : (
        <ProviderInstanceIcon
          driverKind={model.driver}
          displayName={label}
          className="size-4"
          iconClassName="size-4"
        />
      )}
      <span className="min-w-0 truncate" data-chat-provider-model-picker-label="true">
        {label}
      </span>
    </ComposerControl>
  );
}

interface StagedFile {
  readonly key: string;
  readonly file: File;
}

/** A staged image's thumbnail; its object URL lives as long as the element. */
function StagedImage({ file }: { readonly file: File }) {
  return (
    <img
      alt={file.name}
      className="size-full object-cover"
      ref={(image) => {
        if (!image) return;
        const url = URL.createObjectURL(file);
        image.src = url;
        return () => URL.revokeObjectURL(url);
      }}
    />
  );
}

const COMPOSER_ACTION =
  "relative flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full shadow-xs focus-visible:outline-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-64 pointer-coarse:after:absolute pointer-coarse:after:size-11";

function GuestComposer({
  connection,
  model,
  stopRunId,
  onSent,
}: {
  readonly connection: GuestConnection;
  readonly model: GuestThreadModel;
  /** The active run a guest can stop, else null: Stop does not render. */
  readonly stopRunId: RunId | null;
  readonly onSent: (id: GuestMessageId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const draftKey = `supaterm:guest-draft:${connection.shareId}`;
  const [text, setDraft] = useState(() => sessionStorage.getItem(draftKey) ?? "");
  const setText = (next: string) => {
    setDraft(next);
    if (next === "") sessionStorage.removeItem(draftKey);
    else sessionStorage.setItem(draftKey, next);
  };
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [form, setForm] = useState<HTMLFormElement | null>(null);
  const skillMenu = useGuestSkillMenu({
    connection,
    inputRef,
    text,
    onPick: (next, caret) => {
      textEdits.current += 1;
      flushSync(() => setText(next));
      inputRef.current?.setSelectionRange(caret, caret);
    },
  });
  const [files, setFiles] = useState<ReadonlyArray<StagedFile>>([]);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nextFileKey = useRef(0);
  const textEdits = useRef(0);
  const unansweredKey = `supaterm:guest-unanswered:${connection.shareId}`;
  const unansweredFiles = useRef(files);
  const { resolvedTheme } = useTheme();
  const addFiles = (added: ReadonlyArray<File>) => {
    if (added.length === 0) return;
    const next = [
      ...files,
      ...added.map((file) => ({ key: `staged-${nextFileKey.current++}`, file })),
    ];
    const problem = guestFilesProblem(
      next.map((staged) => staged.file),
      m,
    );
    setError(problem);
    if (problem === null) setFiles(next);
  };
  const send = async () => {
    const trimmed = text.trim();
    if ((trimmed === "" && files.length === 0) || sending) return;
    setSending(true);
    const sentFiles = files;
    const sentTextEdit = textEdits.current;
    const retried = Option.getOrNull(decodeUnansweredSend(sessionStorage.getItem(unansweredKey)));
    const submissionId =
      retried?.text === trimmed && unansweredFiles.current === sentFiles
        ? retried.id
        : randomUUID();
    sessionStorage.setItem(
      unansweredKey,
      encodeUnansweredSend({ id: submissionId, text: trimmed }),
    );
    unansweredFiles.current = sentFiles;
    const form = new FormData();
    form.append("submissionId", submissionId);
    form.append("text", trimmed);
    for (const staged of sentFiles) form.append("file", staged.file, staged.file.name);
    const outcome = await postGuestRoute(connection, "messages", { body: form });
    const failure = outcome.status === "done" ? null : outcome.message;
    if (outcome.status !== "unanswered") sessionStorage.removeItem(unansweredKey);
    setSending(false);
    setError(failure);
    // Keep anything typed or attached while the request was in flight.
    if (failure === null) {
      onSent(GuestMessageId.make(`${connection.shareId}:${submissionId}`));
      if (textEdits.current === sentTextEdit) setText("");
      setFiles((current) => current.filter((staged) => !sentFiles.includes(staged)));
    }
  };
  const stop = async () => {
    if (stopRunId === null || stopping) return;
    setStopping(true);
    const failure = await postGuest(connection, "stop", { runId: stopRunId });
    setStopping(false);
    setError(failure);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (skillMenu.onKeyDown(event)) return;
    // Same as the app composer: Enter sends, Shift/Alt+Enter and IME composition are left alone.
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.altKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      if (!event.repeat) void send();
    }
  };
  // As in the app composer: pasted images attach, and other files attach when no text came along.
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(event.clipboardData.files);
    const hasImage = pasted.some((file) => file.type.startsWith("image/"));
    if (pasted.length === 0 || (!hasImage && event.clipboardData.getData("text/plain") !== "")) {
      return;
    }
    event.preventDefault();
    addFiles(pasted);
  };
  return (
    <form
      ref={setForm}
      data-chat-composer-form="true"
      className="relative flex flex-col gap-2 rounded-3xl border border-border bg-card px-4 pt-3 pb-2.5 shadow-composer [--chat-composer-drawer-inset:1rem] dark:shadow-composer-dark"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      {files.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={gt`Attached files`}>
          {files.map((staged) => (
            <li
              key={staged.key}
              className="flex h-14 min-w-0 items-center gap-2 overflow-hidden rounded-lg border border-border/80 bg-background/70 pe-1"
            >
              {staged.file.type.startsWith("image/") ? (
                <span className="size-14 shrink-0">
                  <StagedImage file={staged.file} />
                </span>
              ) : (
                <span className="flex min-w-0 items-center gap-2 ps-2 text-sm">
                  <PierreEntryIcon pathValue={staged.file.name} kind="file" theme={resolvedTheme} />
                  <span className="max-w-40 truncate" dir={textDirection(staged.file.name)}>
                    {staged.file.name}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatAttachmentSize(staged.file.size, m, locale)}
                  </span>
                </span>
              )}
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Remove ${{ name: staged.file.name }}`}
                onClick={() => {
                  setError(null);
                  setFiles((current) => current.filter((candidate) => candidate !== staged));
                }}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <DeferredComposerCommandMenuLayer open={skillMenu.open} anchor={form}>
        <ComposerCommandMenu
          listId={skillMenu.listId}
          composerFormRef={{ current: form }}
          items={skillMenu.items}
          resolvedTheme={resolvedTheme}
          isLoading={skillMenu.loading}
          triggerKind="skill"
          activeItemId={skillMenu.activeId}
          onHighlightedItemChange={skillMenu.highlight}
          onSelect={skillMenu.pick}
          onDismiss={skillMenu.dismiss}
        />
      </DeferredComposerCommandMenuLayer>
      <textarea
        ref={inputRef}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-controls={skillMenu.open ? skillMenu.listId : undefined}
        aria-activedescendant={
          skillMenu.open && skillMenu.activeId !== null
            ? composerSuggestionOptionId(skillMenu.listId, skillMenu.activeId)
            : undefined
        }
        aria-label={gt({ context: "message input" })`Message`}
        placeholder={gt({ context: "message input" })`Message`}
        rows={2}
        dir={markdownProseDirection(text)}
        maxLength={GUEST_MESSAGE_MAX_LENGTH}
        value={text}
        onChange={(event) => {
          textEdits.current += 1;
          setText(event.target.value);
          skillMenu.track(event.target.value, event.target.selectionStart);
        }}
        onSelect={(event) =>
          skillMenu.track(event.currentTarget.value, event.currentTarget.selectionStart)
        }
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        className="max-h-60 min-h-12 w-full resize-none bg-transparent text-base outline-none field-sizing-content placeholder:text-placeholder pointer-fine:text-sm"
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          aria-label={gt`Files to attach`}
          onChange={(event) => {
            addFiles(Array.from(event.target.files ?? []));
            // The same file can be picked again after it is removed.
            event.target.value = "";
          }}
        />
        <ComposerControl
          aria-label={gt`Attach files`}
          onClick={() => fileInputRef.current?.click()}
        >
          <ComposerControlIcon icon={PaperclipIcon} />
        </ComposerControl>
        <GuestModelLabel model={model} />
        {error === null ? null : (
          <p
            role="alert"
            className="order-last min-w-0 basis-full text-xs text-destructive sm:order-none sm:flex-1 sm:basis-0"
          >
            {error}
          </p>
        )}
        <div className="ms-auto flex shrink-0 items-center gap-3">
          {stopRunId === null ? null : (
            <button
              type="button"
              aria-label={stopping ? gt`Stopping` : gt`Stop generation`}
              disabled={stopping}
              onClick={() => void stop()}
              className={cn(COMPOSER_ACTION, "bg-destructive/90 text-white hover:bg-destructive")}
            >
              <SquareIcon weight="fill" aria-hidden className="size-3" />
            </button>
          )}
          <button
            type="submit"
            aria-label={gt({ context: "verb, sends the message" })`Send`}
            disabled={sending || (text.trim() === "" && files.length === 0)}
            className={cn(
              COMPOSER_ACTION,
              "bg-message-action text-message-action-foreground hover:bg-message-action-hover",
            )}
          >
            <ArrowUpIcon aria-hidden className="size-4" />
          </button>
        </div>
      </div>
    </form>
  );
}
