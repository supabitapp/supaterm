import { RunId } from "@supaterm/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@supaterm/contracts/orchestrationV2";
import { commandNotificationLabel } from "@supaterm/shared/toolActivity";
import { formatDuration } from "@supaterm/shared/orchestrationTimingCopy";
import {
  isSubstantiveReply,
  turnItemFoldReplyEntry,
  TURN_FOLD_CLASSIFICATION_TEXT_MAX_CHARS,
} from "@supaterm/shared/turnFoldReplies";
import { msg, part, plural, type M } from "gt-i18n";

type Item = OrchestrationV2TurnItem;

export interface AnswerEntry {
  readonly id: string;
  readonly createdAt: string;
  readonly runId: RunId | null;
  readonly items?: readonly Item[];
  readonly prompt?: boolean;
  readonly steer?: boolean;
  readonly commentary?: boolean;
  readonly reply?: {
    readonly text: string;
    readonly streaming: boolean;
    readonly updatedAt: string;
  };
  readonly keep?: boolean;
  readonly questionAnswer?: boolean;
  readonly work?: boolean;
  readonly historyEndOrdinal?: number | undefined;
}

export function isInteractiveUpdate(item: Item | undefined) {
  return (
    item?.type === "system_notice" || turnItemFoldReplyEntry(item).kind === "interactive-pause"
  );
}

export function createAnswerEntryReader<T extends object>(read: (entry: T) => AnswerEntry) {
  const cache = new WeakMap<T, AnswerEntry>();
  return (entry: T) => {
    let result = cache.get(entry);
    if (!result) {
      result = read(entry);
      cache.set(entry, result);
    }
    return result;
  };
}

export function answerWakeTargets(entries: readonly AnswerEntry[]) {
  const targets = new Map<RunId, RunId>();
  if (!entries.some((entry) => entry.items?.[0]?.type === "notification")) return targets;
  const agents = new Map<string, RunId>();
  const commands = new Map<string, { runId: RunId; prompt: number } | null>();
  let prompt = 0;
  const seen = new Set<RunId>();
  let current: RunId | null = null;
  let deferred = false;
  let steered = false;
  for (const entry of entries) {
    const { runId } = entry;
    if (entry.prompt) {
      steered = !!entry.steer || (runId !== null && seen.has(runId));
      current = runId;
      agents.clear();
      prompt += 1;
      if (runId) seen.add(runId);
      continue;
    }
    if (runId === null) continue;
    const first = entry.items?.[0];
    if (
      !seen.has(runId) &&
      first?.type === "notification" &&
      first.outcome === "completed" &&
      current !== null
    ) {
      const source = first.source;
      const origin =
        first.sourceRunId === undefined
          ? undefined
          : (targets.get(first.sourceRunId) ?? first.sourceRunId);
      let matches = false;
      if (source.kind === "delegated_task") {
        matches =
          source.taskIds.length > 0 && source.taskIds.every((id) => agents.get(id) === current);
      } else if (source.kind === "subagent") {
        matches =
          source.childThreadId != null
            ? agents.get(source.childThreadId) === current
            : !steered && origin === current;
      } else if (source.kind === "command" && (source.commandCount ?? 1) === 1) {
        const label = (first.detail ?? commandNotificationLabel(first)?.command)?.trim();
        const launch = label ? commands.get(label) : undefined;
        matches =
          origin !== undefined
            ? !steered && origin === current
            : !deferred &&
              !!label &&
              !first.detailTruncated &&
              !label.endsWith("…") &&
              launch?.prompt === prompt &&
              launch.runId === current;
      }
      if (matches && (origin === undefined || origin === current)) {
        targets.set(runId, current);
      }
    }
    seen.add(runId);
    current = targets.get(runId) ?? runId;
    for (const item of entry.items ?? []) {
      if (item.deferredWork) deferred = true;
      if (item.type === "subagent") {
        agents.set(item.subagentId, current);
        if (item.childThreadId) agents.set(item.childThreadId, current);
      } else if (item.type === "command_execution" && !item.monitor) {
        for (const value of [item.input, item.description]) {
          const label = value?.trim();
          if (!label) continue;
          const launch = commands.get(label);
          if (launch === undefined) commands.set(label, { runId: current, prompt });
          else if (launch?.runId !== current || launch.prompt !== prompt) commands.set(label, null);
        }
      }
    }
  }
  return targets;
}

function updateHeadline(markdown: string) {
  const line =
    markdown
      .slice(0, 512)
      .split("\n")
      .map((text) => text.trim())
      .find((text) => /[\p{L}\p{N}]/u.test(text) && !text.startsWith("```")) ??
    markdown.slice(0, 512).trim();
  const plain = line
    .replace(/^(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*`]+|~~|(?<!\w)_+|_+(?!\w)/g, "")
    .trim();
  return /^.+?[.!?](?=\s|$)/u.exec(plain)?.[0] ?? (plain || line);
}

export const updateRunId = (entryId: string) => RunId.make(`update:${entryId}`);

interface Update {
  readonly replyId: string;
  readonly createdAt: string;
  readonly text: string;
  readonly entryIds: readonly string[];
  readonly historyEndOrdinal?: number | undefined;
}

export interface AnswerFold {
  readonly runId: RunId;
  readonly createdAt: string;
  readonly hiddenEntryIds: ReadonlySet<string>;
  readonly entryIds: ReadonlySet<string>;
  readonly label: string;
  readonly updates?: readonly Update[];
  readonly workingSince?: string;
  readonly historyEndOrdinal?: number | undefined;
  readonly deferredWorkItemIds?: readonly string[];
}

export function workingForLabel(elapsedMs: number, resolve: M) {
  const duration =
    elapsedMs >= 1000
      ? formatDuration(Math.floor(elapsedMs / 1000) * 1000, resolve)
      : resolve(msg`${{ seconds: 0 }}s`);
  return resolve(msg`Working for ${{ duration }}`);
}

function updateLabel(count: number, resolve: M) {
  return resolve(
    msg`${plural({ count }, { one: part`${{ count }} update`, other: part`${{ count }} updates` })}`,
  );
}

function subagentCountLabel(count: number, resolve: M) {
  return resolve(
    msg`${plural({ count }, { one: part`${{ count }} subagent`, other: part`${{ count }} subagents` })}`,
  );
}

export function foldAnswerUpdates(
  entries: readonly AnswerEntry[],
  wakes: ReadonlyMap<RunId, RunId>,
  folds: Map<string, AnswerFold>,
  activeRunId: RunId | null,
  workingSince: string | null,
  resolve: M,
  zen = false,
) {
  let prompt: AnswerEntry | undefined;
  let root: RunId | null = null;
  let section: AnswerEntry[] = [];
  const finish = (beforePrompt: boolean) => {
    if (!root || !section.length) return;
    const replies = section.filter(
      (entry): entry is AnswerEntry & { reply: NonNullable<AnswerEntry["reply"]> } =>
        entry.reply !== undefined && !entry.keep && entry.reply.text.trim().length > 0,
    );
    if (
      replies.length < 2 ||
      (zen && !section.some((entry) => entry.runId && wakes.has(entry.runId)))
    )
      return;
    const latest = replies.at(-1)!;
    const existing = section.flatMap((entry) => folds.get(entry.id) ?? []);
    const ids = new Set(existing.flatMap((fold) => [...fold.hiddenEntryIds]));
    if (beforePrompt && latest.commentary && ids.has(latest.id)) return;
    const previous = replies.slice(0, -1);
    const useful = previous.findLast(
      (entry) => !entry.commentary && isSubstantiveReply(entry.reply),
    );
    const short = latest.commentary || !isSubstantiveReply(latest.reply);
    const keep =
      short &&
      (latest.reply.streaming ||
        (latest.runId === activeRunId && previous.at(-1)?.runId !== latest.runId) ||
        (useful &&
          (useful.reply.text.trim().length >= TURN_FOLD_CLASSIFICATION_TEXT_MAX_CHARS ||
            useful.runId !== latest.runId ||
            !ids.has(useful.id))))
        ? (useful ?? previous.at(-1))
        : undefined;
    const earlier = new Set<AnswerEntry>(
      previous.filter((entry) => entry !== keep && !entry.reply.streaming),
    );
    let precedingReply: AnswerEntry | undefined;
    for (const entry of section) {
      if (entry.reply && !entry.keep) precedingReply = entry;
      if (entry.questionAnswer && precedingReply && !precedingReply.commentary)
        earlier.delete(precedingReply);
    }
    if (!earlier.size && existing.length < 2 && !keep) return;
    const first = existing[0];
    const live =
      !beforePrompt && workingSince && section.some((entry) => entry.runId === activeRunId)
        ? workingSince
        : null;
    const agents = new Set<string>();
    const updates: Update[] = [];
    let pending: string[] = [];
    let lastHidden: AnswerEntry | undefined;
    let previousRun = root;
    for (const entry of section) {
      const wake = entry.runId && entry.runId !== previousRun && wakes.has(entry.runId);
      previousRun = entry.runId ?? previousRun;
      for (const item of entry.items ?? []) {
        if (item.type === "subagent") agents.add(item.childThreadId ?? item.subagentId);
      }
      if (
        entry.keep ||
        (entry.reply && !earlier.has(entry)) ||
        (!wake && entry.items?.[0]?.type === "notification")
      )
        ids.delete(entry.id);
      else if (
        earlier.has(entry) ||
        (!zen &&
          (entry.work ||
            (wake && entry.runId !== activeRunId && entry.items?.[0]?.type === "notification")))
      )
        ids.add(entry.id);
      if (ids.has(entry.id)) {
        pending.push(entry.id);
        lastHidden = entry;
      }
      if (!entry.reply) continue;
      if (earlier.has(entry)) {
        updates.push({
          replyId: entry.id,
          createdAt: entry.createdAt,
          text: entry.reply.text,
          entryIds: pending,
          historyEndOrdinal: entry.historyEndOrdinal,
        });
      }
      pending = [];
    }
    for (const entry of section) folds.delete(entry.id);
    if (!lastHidden) return;
    const start = section.find((entry) => ids.has(entry.id) || entry.reply)!;
    const createdAt = first?.createdAt ?? prompt?.createdAt ?? start.createdAt;
    const elapsed = Date.parse(latest.reply.updatedAt) - Date.parse(createdAt);
    const label = live
      ? null
      : (first?.label ??
        (elapsed > 0
          ? resolve(msg`Worked for ${{ duration: formatDuration(elapsed, resolve) }}`)
          : resolve(msg("Worked"))));
    const deferred = existing.flatMap((fold) => fold.deferredWorkItemIds ?? []);
    folds.set(start.id, {
      runId: first?.runId ?? (prompt?.steer ? RunId.make(`${root}:steer:${prompt.id}`) : root),
      createdAt,
      hiddenEntryIds: ids,
      entryIds: new Set(section.map((entry) => entry.id)),
      historyEndOrdinal: lastHidden.historyEndOrdinal,
      ...(deferred.length && { deferredWorkItemIds: deferred }),
      ...(live && { workingSince: live }),
      updates,
      label: [
        ...(label ? [label] : []),
        ...(updates.length ? [updateLabel(updates.length, resolve)] : []),
        ...(agents.size ? [subagentCountLabel(agents.size, resolve)] : []),
      ].join(" · "),
    });
  };
  for (const entry of entries) {
    const key: RunId | null = entry.runId ? (wakes.get(entry.runId) ?? entry.runId) : root;
    if (entry.prompt || (key !== null && key !== root)) {
      finish(entry.prompt === true);
      section = [];
      prompt = entry.prompt ? entry : undefined;
      root = entry.prompt && entry.runId === null ? RunId.make(`runless:${entry.id}`) : key;
      if (entry.prompt) continue;
    }
    section.push(entry);
  }
  finish(false);
}

export function discloseAnswerUpdates(
  folds: ReadonlyMap<string, AnswerFold>,
  expanded: ReadonlySet<RunId> | undefined,
  hidden: Set<string>,
) {
  const lines = new Map<string, Update & { headline: string }>();
  for (const fold of folds.values()) {
    if (!expanded?.has(fold.runId)) {
      for (const id of fold.hiddenEntryIds) hidden.add(id);
      continue;
    }
    for (const update of fold.updates ?? []) {
      lines.set(update.entryIds[0]!, { ...update, headline: updateHeadline(update.text) });
      if (!expanded.has(updateRunId(update.replyId))) {
        for (const id of update.entryIds) hidden.add(id);
      }
    }
  }
  return lines;
}
