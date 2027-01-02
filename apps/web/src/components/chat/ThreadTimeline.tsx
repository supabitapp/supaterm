import { useAtomValue } from "@effect/atom-react";
import {
  type CaptainCounts,
  type CaptainRequest,
  captainStatus,
  selectCaptainConversation,
} from "@supaterm/client-runtime/state/captain";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ThreadCaptain } from "@supaterm/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react";
import { type ComponentProps, useLayoutEffect, useState } from "react";
import {
  createTimelineEntriesProjector,
  type TimelineEntriesInput,
  type TimelineEntry,
} from "../../session-logic";
import {
  useThreadCatchingUp,
  useThreadNodes,
  useTimelineVisibleTurnItems,
} from "../../state/entities";
import { captainRequestsAtom } from "../../state/threads";
import {
  peekRememberedThreadTimeline,
  rememberReadyThreadTimeline,
  resolveThreadSwitchTimeline,
  timelineHasEphemeralPreviewUrls,
} from "../ChatView.logic";
import { CaptainStatusLine } from "./CaptainStatusLine";
import { FileLinkOpenerContext } from "../files/fileLinkOpener";
import { openFileLinkFromChat } from "../files/FilePreviewDialog";
import { MessagesTimeline } from "./MessagesTimeline";
import { CaptainTimelineContext } from "./TimelineRowParts";

const NO_CAPTAIN_REQUESTS_ATOM = Atom.make<ReadonlyArray<CaptainRequest>>([]);

/**
 * The timeline with the streamed text. ChatView reads the thread through its quiet
 * atoms, which hold through text deltas; this reads the live turn items, so a
 * reasoning delta re-renders the timeline without re-rendering ChatView. Streamed
 * assistant text reaches only its own row, through useAssistantMessageText.
 */
export function ThreadTimeline({
  threadDetailRef,
  entriesInput,
  draftEntries,
  activeThreadKey,
  syncing,
  detailLoading,
  captain,
  captainWorking,
  captainSending,
  captainCounts,
  onShowCaptainActivity,
  ...timelineProps
}: Omit<ComponentProps<typeof MessagesTimeline>, "timelineEntries"> & {
  /** Null until the thread's detail may load; see resolveThreadDetailRef. */
  threadDetailRef: ScopedThreadRef | null;
  /** Without the nodes: every tool call replaces them, so the timeline reads them itself. */
  entriesInput: Omit<TimelineEntriesInput, "visibleTurnItems" | "nodes">;
  /** A local draft's optimistic rows; null for a server thread. */
  draftEntries: ReadonlyArray<TimelineEntry> | null;
  activeThreadKey: string | null;
  syncing: boolean;
  detailLoading: boolean;
  /** Set while the thread is a captain whose work stays hidden. */
  captain: ThreadCaptain | null;
  captainWorking: boolean;
  /** A message to the captain is still in the outbox. */
  captainSending: boolean;
  captainCounts: CaptainCounts;
  onShowCaptainActivity: () => void;
}) {
  const m = useMessages();
  const allTurnItems = useTimelineVisibleTurnItems(threadDetailRef);
  const visibleTurnItems = selectCaptainConversation(allTurnItems, captain);
  const captainRequests = useAtomValue(
    captain === null || threadDetailRef === null
      ? NO_CAPTAIN_REQUESTS_ATOM
      : captainRequestsAtom(threadDetailRef),
  );
  const status =
    captain === null || detailLoading
      ? null
      : captainStatus(
          {
            rows: allTurnItems,
            shown: visibleTurnItems,
            sending: captainSending && captainWorking,
            working: captainWorking,
            counts: captainCounts,
            requests: captainRequests,
          },
          m,
        );
  const nodes = useThreadNodes(threadDetailRef);
  // A thread reopened from memory reads "live" until its sync answers, so `syncing` misses it.
  // Only a working thread follows its end smoothly, so only that one listens.
  const awaitingSync = useThreadCatchingUp(timelineProps.isWorking ? threadDetailRef : null);
  const remembered = peekRememberedThreadTimeline<ReadonlyArray<TimelineEntry>>(activeThreadKey);
  const [projectTimelineEntries] = useState(createTimelineEntriesProjector);
  const serverEntries = projectTimelineEntries(
    { ...entriesInput, nodes, visibleTurnItems },
    activeThreadKey,
    remembered,
  );
  const entries = draftEntries ?? serverEntries;
  const displayedEntries = resolveThreadSwitchTimeline({
    loading: entries.length === 0 && syncing,
    activeThreadKey,
    nextEntries: entries,
    rememberedForActive: remembered,
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- stores the committed ready timeline in the module-level cache used during thread switches
  useLayoutEffect(() => {
    if (detailLoading || entries.length === 0 || timelineHasEphemeralPreviewUrls(entries)) {
      return;
    }
    rememberReadyThreadTimeline({ threadKey: activeThreadKey, entries });
  }, [activeThreadKey, detailLoading, entries]);
  return (
    <FileLinkOpenerContext value={openFileLinkFromChat}>
      <CaptainTimelineContext value={captain !== null}>
        <MessagesTimeline
          {...timelineProps}
          {...(status !== null
            ? {
                footer: (
                  <>
                    <CaptainStatusLine status={status} onShowActivity={onShowCaptainActivity} />
                    {timelineProps.footer}
                  </>
                ),
              }
            : {})}
          syncing={syncing}
          awaitingSync={awaitingSync}
          timelineEntries={displayedEntries}
        />
      </CaptainTimelineContext>
    </FileLinkOpenerContext>
  );
}
