import { unknownThreadLinkLabel } from "@supaterm/shared/threadLinksCopy";
import { resolveLinkedThreadOpen } from "@supaterm/client-runtime/linked-thread";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import { MessagesSquareIcon } from "@supaterm/icons";
import { useNavigate } from "@tanstack/react-router";
import {
  formatThreadLink,
  guessThreadLinkRef,
  threadLinkCandidates,
  type ThreadLink,
} from "@supaterm/shared/threadLinks";

import {
  useShellOmitsThreads,
  useSubagentChildTitles,
  useThreadLinkMetadataSupported,
  useThreadRefs,
} from "../../state/entities";
import { useSideThreadTrigger } from "../../hooks/useSideThreadTrigger";
import { openLinkedThreadRead } from "../../lib/sideThreadNavigation";
import { useEnvironmentConnected, useEnvironmentSaved } from "../../state/environments";
import { useTurnsOnWhenOpened } from "../../state/fleet";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useLinkedThreadLabel } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { environmentThreadShells } from "../../state/threads";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { UnresolvedChip } from "../contextChipParts";
import { ThreadContextChip } from "../ThreadContextChip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useMessages, useGT } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import * as Atom from "effect/reactivity/Atom";

const NO_THREAD_SHELL = Atom.make<EnvironmentThreadShell | null>(null);
const selectShellTitle = (shell: EnvironmentThreadShell | null) =>
  shell === null ? null : shell.title;
const selectShellProjectId = (shell: EnvironmentThreadShell | null) =>
  shell === null ? null : shell.projectId;

function useThreadLinkShellSummary(ref: ScopedThreadRef | null) {
  const shellAtom =
    ref === null ? NO_THREAD_SHELL : environmentThreadShells.quietThreadShellAtom(ref);
  const title = useAtomValue(shellAtom, selectShellTitle);
  const projectId = useAtomValue(shellAtom, selectShellProjectId);
  return title === null ? null : { title, projectId };
}

/**
 * `label` is the link's written text; an autolink has none. `threadRef` is the thread whose
 * message holds the link; a linked environment's thread opens read-only in its right panel.
 */
export function MarkdownThreadLink(props: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef | null;
  readonly link: ThreadLink;
  readonly label: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const trigger = useSideThreadTrigger();
  const candidates = threadLinkCandidates(props.link, props.environmentId);
  const writtenRef = candidates[0]!;
  const environmentId = writtenRef.environmentId;
  const written = useThreadLinkShellSummary(writtenRef);
  const decodedRef = written === null ? (candidates[1] ?? null) : null;
  const decoded = useThreadLinkShellSummary(decodedRef);
  const local =
    written !== null
      ? { ref: writtenRef, metadata: written }
      : decodedRef !== null && decoded !== null
        ? { ref: decodedRef, metadata: decoded }
        : null;
  const canLookUp = useThreadLinkMetadataSupported(environmentId);
  const lookup = useEnvironmentQuery(
    local === null && canLookUp
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId,
          input: { threadIds: candidates.map((ref) => ref.threadId) },
        })
      : null,
  );
  const target =
    local ??
    candidates.flatMap((ref) => {
      const metadata = lookup.data?.[ref.threadId];
      return metadata ? [{ ref, metadata }] : [];
    })[0] ??
    null;
  const missing = target === null && (!canLookUp || (lookup.isSuccess && !lookup.isPending));
  const guess = missing && props.link.environmentId === null;
  const refs = useThreadRefs(guess);
  const remoteRef = guess
    ? guessThreadLinkRef(
        props.link,
        refs.filter((ref) => ref.environmentId !== environmentId),
      )
    : null;
  const remote = useThreadLinkShellSummary(remoteRef);
  const resolved = target ?? (remoteRef && remote ? { ref: remoteRef, metadata: remote } : null);
  const childTitles = useSubagentChildTitles(
    missing && resolved === null && props.threadRef?.environmentId === environmentId
      ? props.threadRef
      : null,
  );
  const childRef = candidates.find((ref) => childTitles.has(ref.threadId)) ?? null;
  // Reading the family to settle an absence would hold the server's database reader for seconds.
  const mayBeOmitted = useShellOmitsThreads(environmentId) && !canLookUp;
  const saved = useEnvironmentSaved(environmentId);
  const connected = useEnvironmentConnected(environmentId);
  // A thread on a machine this client is not connected to still reads through the one that links to it.
  const turnsOn = useTurnsOnWhenOpened(environmentId);
  const linkedLabel = useLinkedThreadLabel(
    connected || turnsOn || environmentId === props.environmentId ? null : props.environmentId,
    environmentId,
  );
  const panelRef = props.threadRef;
  // A shell cached from an earlier connection does not make the thread open there now. Outside a
  // thread there is no panel to read it in, so the link behaves as it does without one.
  if (
    linkedLabel !== undefined &&
    resolveLinkedThreadOpen({
      environmentId,
      viaEnvironmentId: props.environmentId,
      own: saved ? { connected } : undefined,
      linked: true,
    }) === "linked"
  ) {
    const knownTitle = props.label ?? written?.title ?? null;
    const title = knownTitle ?? gt`Thread on ${{ label: linkedLabel }}`;
    return (
      <SharedTooltipTrigger
        render={
          <ContextChip
            kind="thread"
            render={
              <button
                type="button"
                {...trigger(
                  (intent) =>
                    openLinkedThreadRead({
                      panelRef,
                      target: {
                        viaEnvironmentId: props.environmentId,
                        ...writtenRef,
                        label: linkedLabel,
                        title: knownTitle,
                      },
                      intent,
                      navigate,
                    }),
                  // Outside a thread there is no panel to read it in.
                  { panel: panelRef !== null, reference: { ...writtenRef, title } },
                )}
              />
            }
            aria-label={gt`Thread, ${{ title }}`}
            data-markdown-copy={formatThreadLink(writtenRef, title)}
          >
            <MessagesSquareIcon />
            <ContextChipLabel>{title}</ContextChipLabel>
          </ContextChip>
        }
        label={gt`Read the thread on ${{ label: linkedLabel }}`}
      />
    );
  }
  if (missing && resolved === null && childRef === null && !mayBeOmitted && !turnsOn) {
    const unknown = unknownThreadLinkLabel(props.link, props.environmentId, messages);
    return <UnresolvedChip label={props.label ?? unknown} tooltip={unknown} />;
  }
  const ref = resolved?.ref ?? childRef ?? writtenRef;
  const childTitle = childRef === null ? undefined : childTitles.get(childRef.threadId);
  const fallbackTitle = resolved === null && childRef === null ? gt`Thread` : gt`Untitled thread`;
  const title = resolved?.metadata.title.trim() || childTitle || props.label || fallbackTitle;
  return (
    <ThreadContextChip
      record={{ ...ref, title }}
      projectId={resolved?.metadata.projectId ?? null}
      copyMarkdown={formatThreadLink(ref, title)}
    />
  );
}
