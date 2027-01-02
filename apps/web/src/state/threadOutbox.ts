import { withTriagePrompt } from "@supaterm/shared/triagePrompt";
import {
  resolveThreadOutboxDispatchStep,
  threadOutboxCommandIssue,
  shouldRetryThreadOutboxDelivery,
} from "@supaterm/client-runtime/thread-outbox";
import {
  OutboxCommandError,
  createBrowserThreadOutbox,
  type ThreadOutboxEntry,
} from "./threadOutboxDelivery";
import { isDirectUploadConnection } from "@supaterm/client-runtime/connection";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@supaterm/client-runtime/environment";
import type { StartThreadTurnInput } from "@supaterm/client-runtime/operations";
import { EnvironmentThreads } from "@supaterm/client-runtime/state/threads";
import { connectionAtomRuntime } from "../connection/runtime";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import {
  provideAtomRuntime,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  runAttachmentUploadCycle,
  verifyPersistedAttachmentUpload,
} from "@supaterm/client-runtime/state/attachments";
import { AttachmentCreateUploadUrlInput } from "@supaterm/contracts/assets";
import { CommandId, type EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ChatAttachment } from "@supaterm/contracts/chatAttachment";
import type { ScopedThreadRef } from "@supaterm/contracts/environment";
import type { ServerConfig } from "@supaterm/contracts/server";
import { remapComposerContextAttachments } from "@supaterm/shared/composerContextReferences";
import { resolveDefaultWorktreeBaseBranch } from "@supaterm/shared/git";
import { resolveAssetUrl } from "@supaterm/client-runtime/state/assets";
import { sourceControlClients } from "@supaterm/client-runtime/source-control-clients";
import { normalizeThreadPullRequestKey } from "@supaterm/client-runtime/thread-pull-requests";
import { translatableError } from "@supaterm/client-runtime/errors";
import {
  attachmentUploadAdvice,
  attachmentUploadError,
} from "@supaterm/client-runtime/state/attachment-uploads";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { useState, useSyncExternalStore } from "react";
import { shallow } from "zustand/vanilla/shallow";

import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  DraftId,
  finalizePromotedDraftThreadByRef,
  markPromotedDraftThreadByRef,
  restoreFailedBackgroundDraftThread,
  useComposerDraftStore,
} from "../composerDraftStore";
import { attachmentEnvironment } from "./attachments";
import { environmentPresentations } from "./presentation";
import { environmentShell } from "./shell";
import { environmentServerConfigsAtom } from "./server";
import { directThreadEnvironment } from "./threadCommands";
import { readPreparedConnection } from "./session";
import { OutboxTurn, OutboxAttachment, type OutboxVoice } from "./threadOutboxSchema";
import { isVoiceMessageError, transcribeQueuedVoiceTurn } from "./threadOutboxVoice";
import { queuedVoiceTranscriber } from "../speech/queuedVoiceTranscriber";
import { browserThreadOutboxStorage } from "./threadOutboxStorage";
import { randomUUID, newThreadId } from "../lib/utils";
import { assetEnvironment } from "./assets";
import { fetchVcsRefs } from "./vcs";
import { getMessages } from "gt-react";

const decodeUpload = Schema.decodeUnknownSync(AttachmentCreateUploadUrlInput);
const decodeAttachment = Schema.decodeSync(ChatAttachment);
const decodeTurn = Schema.decodeSync(OutboxTurn);

export type PendingThreadTurn = ThreadOutboxEntry<OutboxTurn>;

async function command<A, E, Input>(
  operation: import("@supaterm/client-runtime/state/runtime").AtomCommand<Input, A, E>,
  input: Input,
  stage?: "start-turn",
) {
  const result = await runAtomCommand(appAtomRegistry, operation, input, { reportFailure: false });
  if (result._tag === "Failure") {
    const error = squashAtomCommandFailure(result);
    const issue = threadOutboxCommandIssue(result, error);
    if (issue && (issue !== "unconfirmed" || stage === "start-turn")) {
      throw new OutboxCommandError({ issue });
    }
    throw error;
  }
  return result.value;
}

async function postAttachmentBytes(
  url: string,
  attachment: typeof OutboxAttachment.Type,
  signal: AbortSignal,
): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      body: attachment.bytes,
      headers: { "Content-Type": attachment.mimeType },
      signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
    });
  } catch (error) {
    throw new Error("Attachment upload disconnected.", { cause: error });
  }
  if (!response.ok) {
    const advice = attachmentUploadAdvice(response.status);
    if (advice) throw translatableError(advice);
    throw new Error(
      response.status >= 500 || response.status === 408 || response.status === 429
        ? `Attachment upload (${response.status}) disconnected.`
        : `Attachment upload failed (${response.status}).`,
    );
  }
}

async function uploadAttachment(
  environmentId: EnvironmentId,
  attachment: typeof OutboxAttachment.Type,
) {
  if (attachment.bytes === null)
    throw new Error(`Attach '${attachment.name}' again before sending.`);
  const result = await Effect.runPromise(
    runAttachmentUploadCycle({
      registry: appAtomRegistry,
      createUploadUrl: attachmentEnvironment.createUploadUrl,
      remove: attachmentEnvironment.remove,
      environmentId,
      upload: decodeUpload({
        type: attachment.type,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
      }),
      resolveUploadUrl: (relativeUrl) => {
        const connection = readPreparedConnection(environmentId);
        return connection ? resolveAssetUrl(connection.httpBaseUrl, relativeUrl) : null;
      },
      transport: (url) =>
        Effect.tryPromise({
          try: (signal) => postAttachmentBytes(url, attachment, signal),
          catch: attachmentUploadError,
        }),
    }),
  );
  if (result.status === "failed") throw result.error;
  if (result.status !== "uploaded") throw new Error("Attachment upload disconnected.");
  return decodeAttachment({
    type: attachment.type,
    id: result.attachmentId,
    name: attachment.name,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
    ...(attachment.type === "file" && attachment.source ? { source: attachment.source } : {}),
  });
}

function isThreadOutboxDeliverable(
  environmentId: EnvironmentId,
  read: <A>(atom: Atom.Atom<A>) => A,
) {
  return (
    read(environmentPresentations.presentationAtom(environmentId))?.connection.phase ===
      "connected" &&
    read(environmentShell.stateValueAtom(environmentId)).status === "live" &&
    read(environmentServerConfigsAtom).has(environmentId)
  );
}

export const threadOutboxDeliverableAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => isThreadOutboxDeliverable(environmentId, get)),
);

// The composer's branch and runtime mode for this turn, which the thread itself must carry.
async function applyThreadSettings(payload: OutboxTurn) {
  const { environmentId } = payload;
  const thread = appAtomRegistry
    .get(directThreadEnvironment.snapshotAtom(environmentId))
    ?.threads.find((candidate) => candidate.id === payload.input.threadId);
  if (!thread || payload.input.bootstrap?.createThread) return;
  const target = { environmentId };
  if (payload.branch !== undefined && payload.branch !== thread.branch) {
    await command(directThreadEnvironment.updateMetadata, {
      ...target,
      input: {
        threadId: thread.id,
        commandId: CommandId.make(`${payload.input.commandId}:branch`),
        branch: payload.branch,
      },
    });
  }
  if (thread.runtimeMode !== payload.input.runtimeMode) {
    await command(directThreadEnvironment.setRuntimeMode, {
      ...target,
      input: {
        threadId: thread.id,
        commandId: CommandId.make(`${payload.input.commandId}:runtime`),
        runtimeMode: payload.input.runtimeMode,
      },
    });
  }
}

// Best effort: the thread already exists, so a failed link is only logged.
async function linkCheckoutPullRequest(payload: OutboxTurn, url: string) {
  const parsed = sourceControlClients.parseChangeRequestUrl(url)?.link;
  if (!parsed) return;
  const reference = { ...parsed, url };
  await command(directThreadEnvironment.linkPullRequest, {
    environmentId: payload.environmentId,
    input: {
      threadId: payload.input.threadId,
      ...reference,
      ...normalizeThreadPullRequestKey(reference),
      source: "manual",
    },
  }).catch((error: unknown) => {
    console.warn("Failed to link the checked-out pull request to its thread.", error);
  });
}

const startComposerTurn: typeof directThreadEnvironment.startTurn = {
  label: directThreadEnvironment.startTurn.label,
  run: (registry, target) => {
    const dispatch = directThreadEnvironment.startTurn.run(registry, target);
    const { environmentId, input } = target;
    if (input.bootstrap) return dispatch;
    const runEnded = Stream.unwrap(
      Effect.map(EnvironmentThreads.EnvironmentThreads, (threads) =>
        threads.changes({ environmentId, threadId: input.threadId }, { activeOnly: true }),
      ),
    ).pipe(
      Stream.filter((state) =>
        Option.exists(state.data, (thread) =>
          thread.runs.some(
            (run) => run.userMessageId === input.message.messageId && run.completedAt !== null,
          ),
        ),
      ),
      Stream.runHead,
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.never,
          onSome: ({ sequence }) => Effect.succeed({ sequence }),
        }),
      ),
      provideAtomRuntime(registry, connectionAtomRuntime),
    );
    return Effect.raceFirst(dispatch, runEnded);
  },
};

/** Gives a message sent before its project's default was known the workspace it would start with now. */
async function applyWorkspaceDefault(
  { provisionalWorkspace, pendingWorktree: _, ...payload }: OutboxTurn,
  config: ServerConfig,
): Promise<OutboxTurn> {
  const createThread = payload.input.bootstrap?.createThread;
  if (!provisionalWorkspace || !createThread) return payload;
  const { environmentId } = payload;
  const withBootstrap = (bootstrap: NonNullable<OutboxTurn["input"]["bootstrap"]>): OutboxTurn => ({
    ...payload,
    input: { ...payload.input, bootstrap },
  });
  // A static import would be circular: it reads threads, which read this outbox.
  const { resolveProvisionalWorkspace } = await import("../lib/newDraftWorkspace");
  const workspace = await resolveProvisionalWorkspace(
    scopeProjectRef(environmentId, createThread.projectId),
    config,
  );
  if (workspace.envMode !== "worktree") return withBootstrap({ createThread });
  const { plainProjectBaseBranch, ...folders } = provisionalWorkspace;
  const worktree = { ...folders, ...(workspace.startFromOrigin ? { startFromOrigin: true } : {}) };
  if (createThread.branch)
    return withBootstrap({
      createThread,
      prepareWorktree: { ...worktree, baseBranch: createThread.branch },
      runSetupScript: true,
    });
  if (!workspace.tracksFolders) {
    // A worktree needs a repository, so the composer sends from a plain folder in place too.
    const { isRepo } = await command(fetchVcsRefs, {
      environmentId,
      input: { cwd: provisionalWorkspace.projectCwd, limit: 1 },
    });
    if (!isRepo) return withBootstrap({ createThread });
  }
  return {
    ...withBootstrap({ createThread }),
    pendingWorktree: {
      ...worktree,
      ...(plainProjectBaseBranch ? { plainProjectBaseBranch } : {}),
    },
  };
}

export const webThreadOutbox = createBrowserThreadOutbox<OutboxTurn>({
  storage: browserThreadOutboxStorage,
  registry: appAtomRegistry,
  identify: (payload) => ({
    environmentId: payload.environmentId,
    threadId: payload.input.threadId,
  }),
  now: () => Date.now(),
  canRemoveDelivered: (entry) => {
    if (!entry.payload.input.bootstrap?.createThread) return true;
    const snapshot = appAtomRegistry.get(
      directThreadEnvironment.snapshotAtom(entry.payload.environmentId),
    );
    if (!snapshot) return false;
    return (
      snapshot.threads.some((thread) => thread.id === entry.payload.input.threadId) ||
      snapshot.archivedThreads.some((thread) => thread.id === entry.payload.input.threadId)
    );
  },
  canDeliver: (entry) =>
    isThreadOutboxDeliverable(entry.payload.environmentId, (atom) => appAtomRegistry.get(atom)),
  shouldRetry: (error) =>
    isVoiceMessageError(error) ? error.retryable : shouldRetryThreadOutboxDelivery(error),
  // Nothing has reached the server while a recording is transcribed or the project file is read.
  canChangeAttempted: ({ payload }) =>
    payload.voice !== undefined || payload.provisionalWorkspace !== undefined,
  deliver: async (entry, savePayload) => {
    let payload = { ...entry.payload, localAttachments: [...entry.payload.localAttachments] };
    const { environmentId } = payload;
    const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
    if (!config) throw new Error("Environment is not connected.");
    if (payload.voice) {
      const transcribed = await transcribeQueuedVoiceTurn(payload, queuedVoiceTranscriber);
      payload = { ...transcribed, localAttachments: [...transcribed.localAttachments] };
      await savePayload(payload);
    }
    if (payload.provisionalWorkspace) {
      const resolved = await applyWorkspaceDefault(payload, config);
      payload = { ...resolved, localAttachments: [...resolved.localAttachments] };
      await savePayload(payload);
    }
    if (payload.pendingWorktree) {
      const refs = await command(fetchVcsRefs, {
        environmentId,
        input: { cwd: payload.pendingWorktree.projectCwd, limit: 100, refresh: true },
      });
      const baseBranch = refs.isRepo ? resolveDefaultWorktreeBaseBranch(refs.refs) : null;
      const { pendingWorktree, ...resolved } = payload;
      const { plainProjectBaseBranch: _, ...repositoryWorktree } = pendingWorktree;
      const prepareWorktree = baseBranch
        ? { ...repositoryWorktree, baseBranch }
        : !refs.isRepo &&
            pendingWorktree.requireWorktree !== true &&
            config.environment.capabilities.worktreeLaunchWithoutBaseRef === true
          ? pendingWorktree
          : null;
      if (!prepareWorktree)
        throw new Error(
          refs.isRepo
            ? "No default or current branch is available. Choose a base branch for this worktree."
            : "This project is not a Git repository. Choose Current checkout to start the task.",
        );
      const bootstrap = payload.input.bootstrap;
      payload = {
        ...resolved,
        input: {
          ...payload.input,
          bootstrap: {
            ...bootstrap,
            ...(bootstrap?.createThread && baseBranch
              ? { createThread: { ...bootstrap.createThread, branch: baseBranch } }
              : {}),
            prepareWorktree,
            runSetupScript: true,
          },
        },
      };
      await savePayload(payload);
    }
    for (let index = 0; index < payload.localAttachments.length; index++) {
      let attachment = payload.localAttachments[index]!;
      if (attachment.uploaded) {
        const verified = await Effect.runPromise(
          verifyPersistedAttachmentUpload({
            registry: appAtomRegistry,
            createAssetUrl: assetEnvironment.createUrl,
            environmentId,
            attachmentId: attachment.uploaded.id,
          }),
        );
        if (verified.status === "failed") throw verified.error;
        if (verified.status === "verified") continue;
        const { uploaded: _, ...remaining } = attachment;
        attachment = remaining;
        payload.localAttachments[index] = attachment;
        await savePayload(payload);
      }
      if (attachment.type === "file") {
        const step = resolveThreadOutboxDispatchStep({
          resolve: await getMessages(),
          deliveryAction: "send",
          fileAttachments: [attachment],
          serverConfig: {
            maxFileUploadBytes: config.environment.capabilities.fileAttachments?.maxUploadBytes,
            directRoute: isDirectUploadConnection(
              readPreparedConnection(environmentId),
              config.environment.capabilities.fileAttachments?.tailscalePeer,
            ),
          },
        });
        if (step.step === "restore") throw new Error(step.reason);
      }
      const uploaded = await uploadAttachment(environmentId, attachment);
      payload.localAttachments[index] = { ...attachment, uploaded };
      await savePayload(payload);
    }
    const local = payload.localAttachments;
    const attachments =
      local.length === 0
        ? payload.input.message.attachments
        : local.map((attachment) => {
            if (!attachment.uploaded)
              throw new Error(`Attach '${attachment.name}' again before sending.`);
            return attachment.uploaded;
          });
    const context =
      local.length === 0
        ? payload.input.message.context
        : remapComposerContextAttachments(
            payload.input.message.context,
            local.map((attachment) => ({
              type: attachment.type,
              id: attachment.id,
              name: attachment.name,
              mimeType: attachment.mimeType,
              sizeBytes: attachment.sizeBytes,
            })),
            attachments.map((attachment, index) => ({ id: attachment.id ?? local[index]!.id })),
          );
    await applyThreadSettings(payload);
    const target = { environmentId };
    if (!appAtomRegistry.get(environmentServerConfigsAtom).has(environmentId))
      throw new Error("Environment is not connected.");
    const { context: _, ...message } = payload.input.message;
    await command(
      startComposerTurn,
      {
        ...target,
        input: {
          ...payload.input,
          message: {
            ...message,
            text: withTriagePrompt(message.text, payload.triagePrompt),
            attachments,
            ...(context ? { context } : {}),
          },
          resendAfterSocketLoss: false,
        },
      },
      "start-turn",
    );
    if (payload.linkPullRequestUrl)
      await linkCheckoutPullRequest(payload, payload.linkPullRequestUrl);
    if (payload.draftId) {
      const ref = scopeThreadRef(environmentId, payload.input.threadId);
      markPromotedDraftThreadByRef(ref);
      if (payload.background) finalizePromotedDraftThreadByRef(ref);
    }
  },
});

function prepareThreadOutboxTurn(target: {
  readonly environmentId: EnvironmentId;
  readonly input: StartThreadTurnInput;
  readonly localAttachments?: ReadonlyArray<typeof OutboxAttachment.Type>;
  readonly pendingWorktree?: OutboxTurn["pendingWorktree"];
  readonly provisionalWorkspace?: OutboxTurn["provisionalWorkspace"];
  readonly branch?: string;
  readonly draftId?: DraftId;
  readonly triagePrompt?: string;
  readonly linkPullRequestUrl?: string;
  readonly background?: boolean;
  readonly voice?: OutboxVoice;
}) {
  const commandId = target.input.commandId ?? CommandId.make(randomUUID());
  const payload = decodeTurn({
    environmentId: target.environmentId,
    input: { ...target.input, commandId },
    localAttachments: target.localAttachments ?? [],
    ...(target.triagePrompt ? { triagePrompt: target.triagePrompt } : {}),
    ...(target.voice ? { voice: target.voice } : {}),
    ...(target.pendingWorktree ? { pendingWorktree: target.pendingWorktree } : {}),
    ...(target.provisionalWorkspace ? { provisionalWorkspace: target.provisionalWorkspace } : {}),
    ...(target.branch === undefined ? {} : { branch: target.branch }),
    ...(target.draftId === undefined ? {} : { draftId: target.draftId }),
    ...(target.linkPullRequestUrl === undefined
      ? {}
      : { linkPullRequestUrl: target.linkPullRequestUrl }),
    ...(target.background === undefined ? {} : { background: target.background }),
  });
  return {
    id: payload.input.message.messageId,
    scope: scopedThreadKey(scopeThreadRef(target.environmentId, target.input.threadId)),
    createdAt: target.input.createdAt ?? new Date().toISOString(),
    payload,
  };
}

export function enqueueThreadOutboxTurn(target: Parameters<typeof prepareThreadOutboxTurn>[0]) {
  return webThreadOutbox.enqueue(prepareThreadOutboxTurn(target));
}

export function enqueueThreadOutboxTurns(
  targets: ReadonlyArray<Parameters<typeof prepareThreadOutboxTurn>[0]>,
) {
  return webThreadOutbox.enqueueMany(targets.map(prepareThreadOutboxTurn));
}

/** Cancelling a pending task also cancels the follow-ups queued behind it. */
export async function cancelThreadOutboxTurn(entry: PendingThreadTurn) {
  const cancelled = entry.payload.input.bootstrap?.createThread
    ? await webThreadOutbox.cancelWithFollowing(entry.id)
    : await webThreadOutbox.cancel(entry.id);
  if (!cancelled) throw new Error("Delivery has already started.");
}

/** Rejected thread creation needs fresh identifiers; uncertain sends cannot be edited. */
export async function replaceThreadOutboxTurn(entry: PendingThreadTurn, payload: OutboxTurn) {
  const threadId =
    entry.status === "failed" && payload.input.bootstrap?.createThread
      ? newThreadId()
      : payload.input.threadId;
  const scope = scopedThreadKey(scopeThreadRef(payload.environmentId, threadId));
  const edited = decodeTurn({
    ...payload,
    input: { ...payload.input, threadId, commandId: CommandId.make(randomUUID()) },
  });
  // Follow-ups queued behind a rejected task move with it to its new thread.
  const changed =
    scope === entry.scope
      ? await webThreadOutbox.edit(entry.id, edited, scope)
      : await webThreadOutbox.editWithFollowing(entry.id, edited, scope, (followUp) => ({
          ...followUp,
          input: { ...followUp.input, threadId },
        }));
  if (!changed) throw new Error("Delivery has already started. Reconnect to confirm the message.");
  if (threadId !== entry.payload.input.threadId && payload.draftId) {
    const draftId = DraftId.make(payload.draftId);
    const draft = useComposerDraftStore.getState().getDraftSession(draftId);
    if (draft) restoreFailedBackgroundDraftThread(draftId, draft, threadId);
  }
  return threadId !== entry.payload.input.threadId
    ? scopeThreadRef(payload.environmentId, threadId)
    : null;
}

export function useThreadOutbox() {
  return useSyncExternalStore(webThreadOutbox.subscribe, webThreadOutbox.getSnapshot);
}

export function useHasPendingTurns(scope: string, transcribingId: string | undefined) {
  return useSyncExternalStore(webThreadOutbox.subscribe, () =>
    webThreadOutbox
      .getSnapshot()
      .some(
        (entry) =>
          entry.scope === scope && entry.status !== "delivered" && entry.id !== transcribingId,
      ),
  );
}

export function useInlineOutboxTurns(scope: string, serverIds: ReadonlySet<string>) {
  const head = useSyncExternalStore(webThreadOutbox.subscribe, () =>
    webThreadOutbox
      .getSnapshot()
      .find((entry) => entry.scope === scope && entry.status !== "delivered"),
  );
  const [previous, setPrevious] = useState<ReadonlyArray<PendingThreadTurn>>([]);
  const inline = previous.filter(
    (entry) =>
      entry.scope === scope &&
      entry.id !== head?.id &&
      entry.attempted &&
      entry.status === "pending" &&
      !serverIds.has(entry.id),
  );
  if (
    head &&
    !head.payload.input.bootstrap?.createThread &&
    !head.payload.voice &&
    head.payload.input.dispatchMode === "auto" &&
    !serverIds.has(head.id)
  ) {
    inline.push(head);
  }
  if (shallow(previous, inline)) return previous;
  setPrevious(inline);
  return inline;
}

export function useTranscribingTurn(scope: string) {
  return useSyncExternalStore(webThreadOutbox.subscribe, () =>
    webThreadOutbox
      .getSnapshot()
      .find(
        (entry) =>
          entry.scope === scope && entry.payload.voice && webThreadOutbox.isSending(entry.id),
      ),
  );
}

export function usePendingThreadCreation(ref: ScopedThreadRef | null) {
  const scope = ref ? scopedThreadKey(ref) : null;
  const snapshot = () =>
    webThreadOutbox
      .getSnapshot()
      .find(
        (entry) =>
          entry.scope === scope && entry.payload.input.bootstrap?.createThread !== undefined,
      ) ?? null;
  return useSyncExternalStore(webThreadOutbox.subscribe, snapshot);
}

export function readPendingThreadCreation(ref: ScopedThreadRef) {
  const scope = scopedThreadKey(ref);
  return (
    webThreadOutbox
      .getSnapshot()
      .find(
        (entry) =>
          entry.scope === scope && entry.payload.input.bootstrap?.createThread !== undefined,
      ) ?? null
  );
}

export function useThreadOutboxLoaded() {
  return useSyncExternalStore(webThreadOutbox.subscribe, webThreadOutbox.isLoaded);
}

export async function clearThreadOutboxEnvironment(environmentId: EnvironmentId) {
  await webThreadOutbox.clearEnvironment(environmentId);
}
