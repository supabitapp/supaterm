import { EnvironmentId, MessageId, ThreadId } from "@supaterm/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";

export interface ThreadOutboxMessageIdentity {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
}

export interface ThreadOutboxMessageStorage<Message> {
  readonly load: () => Promise<{
    readonly messages: ReadonlyArray<Message>;
    readonly errors: ReadonlyArray<unknown>;
  }>;
  /** False means another client already removed this message. */
  readonly write: (message: Message) => Promise<void | boolean>;
  readonly remove: (message: Message) => Promise<void>;
  /** Commits a batch atomically before any message is published. */
  readonly writeMany?: (messages: ReadonlyArray<Message>) => Promise<void>;
}

function groupThreadOutboxMessages<Message extends { readonly createdAt: string }>(
  messages: ReadonlyArray<Message>,
  identify: (message: Message) => ThreadOutboxMessageIdentity,
  compare: (left: Message, right: Message) => number = (left, right) =>
    left.createdAt.localeCompare(right.createdAt),
): Record<string, ReadonlyArray<Message>> {
  const deduplicated = new Map<MessageId, Message>();
  for (const message of messages) deduplicated.set(identify(message).messageId, message);
  const grouped: Record<string, Array<Message>> = {};
  for (const message of deduplicated.values()) {
    const { environmentId, threadId } = identify(message);
    (grouped[`${environmentId}:${threadId}`] ??= []).push(message);
  }
  for (const queue of Object.values(grouped)) queue.sort(compare);
  return grouped;
}

export function flattenThreadOutboxMessages<Message>(
  queues: Record<string, ReadonlyArray<Message>>,
): ReadonlyArray<Message> {
  return Object.values(queues).flat();
}

export class ThreadOutboxManagerError extends Schema.TaggedError<ThreadOutboxManagerError>()(
  "ThreadOutboxManagerError",
  {
    operation: Schema.Literals([
      "load",
      "enqueue",
      "update",
      "remove",
      "clear-environment-load",
      "clear-environment-remove",
    ]),
    environmentId: Schema.NullOr(EnvironmentId),
    threadId: Schema.NullOr(ThreadId),
    messageId: Schema.NullOr(MessageId),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Thread outbox operation ${this.operation} failed for environment ${this.environmentId ?? "unknown"}, thread ${this.threadId ?? "unknown"}, message ${this.messageId ?? "unknown"}.`;
  }
}

export interface ThreadOutboxManagerOptions<Message extends { readonly createdAt: string }> {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly storage: ThreadOutboxMessageStorage<Message>;
  readonly identify: (message: Message) => ThreadOutboxMessageIdentity;
  readonly compare?: (left: Message, right: Message) => number;
  readonly equals?: (left: Message, right: Message) => boolean;
  readonly warn?: (message: string, error: unknown) => void;
}

/** Shared durable queue ownership. Platforms supply their existing message format and storage. */
export function createThreadOutboxManager<Message extends { readonly createdAt: string }>(
  options: ThreadOutboxManagerOptions<Message>,
) {
  const queuedMessagesByThreadKeyAtom = Atom.make<Record<string, ReadonlyArray<Message>>>({}).pipe(
    Atom.keepAlive,
    Atom.withLabel("client:thread-outbox:queued-messages"),
  );
  const identify = options.identify;
  const groupMessages = (messages: ReadonlyArray<Message>) =>
    groupThreadOutboxMessages(messages, identify, options.compare);
  const messagesAtom = Atom.make((get) => {
    const messages = flattenThreadOutboxMessages(get(queuedMessagesByThreadKeyAtom));
    return options.compare ? [...messages].sort(options.compare) : messages;
  }).pipe(Atom.keepAlive);
  const warn =
    options.warn ??
    ((message: string, error: unknown) => {
      Effect.runSync(Effect.logWarning(message, error));
    });
  const failure = (
    operation: ThreadOutboxManagerError["operation"],
    cause: unknown,
    message?: Message,
    environmentId: EnvironmentId | null = null,
  ) =>
    new ThreadOutboxManagerError({
      operation,
      ...(message ? identify(message) : { environmentId, threadId: null, messageId: null }),
      cause,
    });
  let loadPromise: Promise<boolean> | null = null;
  let mutationQueue: Promise<void> = Promise.resolve();
  // Monotonic per-message write counter. Every accepted write (enqueue publish
  // or update) bumps it, so a writer that captured a revision before slow work
  // (an attachment upload) is rejected before its stale payload reaches disk.
  const revisions = new Map<MessageId, number>();
  const bumpRevision = (messageId: MessageId): void => {
    revisions.set(messageId, (revisions.get(messageId) ?? 0) + 1);
  };

  const serialize = <A>(mutation: () => Promise<A>): Promise<A> => {
    const result = mutationQueue.then(mutation, mutation);
    mutationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  const currentMessages = (): ReadonlyArray<Message> => options.registry.get(messagesAtom);

  const setMessages = (messages: ReadonlyArray<Message>): void => {
    options.registry.set(queuedMessagesByThreadKeyAtom, groupMessages(messages));
  };

  // Readable messages can be used after a partial load. Only a complete load
  // returns true, so cleanup cannot delete files owned by unreadable records.
  // A later call retries failed reads without replacing live message objects.
  const load = (): Promise<boolean> => {
    if (loadPromise !== null) {
      return loadPromise;
    }
    loadPromise = serialize(async () => {
      const result = await options.storage.load();
      const current = currentMessages();
      const currentIds = new Set(current.map((message) => identify(message).messageId));
      const recovered = result.messages.filter(
        (message) =>
          !currentIds.has(identify(message).messageId) &&
          !revisions.has(identify(message).messageId),
      );
      // Accepted edits and removals win over a later disk read. Retaining
      // current objects also keeps retries from restarting the drain.
      if (recovered.length > 0) setMessages([...recovered, ...current]);
      if (result.errors.length > 0) {
        throw new AggregateError(result.errors, "Some queued messages could not be read.");
      }
      return true;
    }).catch((cause) => {
      loadPromise = null;
      warn("[thread-outbox] failed to load persisted messages", failure("load", cause));
      return false;
    });
    return loadPromise;
  };

  // The queued atom drives the composer's immediate "queued" feedback, so it
  // is published synchronously; the durable write happens behind it and rolls
  // the message back out if it fails (durability only matters for crash
  // recovery, not for the in-session queue).
  const enqueue = (message: Message): Promise<void> => {
    bumpRevision(identify(message).messageId);
    setMessages([
      ...currentMessages().filter(
        (candidate) => identify(candidate).messageId !== identify(message).messageId,
      ),
      message,
    ]);
    return serialize(async () => {
      try {
        await options.storage.write(message);
      } catch (cause) {
        // Roll back by reference, not messageId: a retry enqueue with the same
        // id may have optimistically replaced this attempt while the write was
        // in flight, and its entry must survive this attempt's failure.
        setMessages(currentMessages().filter((candidate) => candidate !== message));
        // A concurrent update losing its post-write race compensates by
        // persisting this message's payload before this write settles. When
        // no same-id entry survives the rollback, drop that disk copy too, or
        // a restart resurrects a message the queue no longer holds.
        if (
          !currentMessages().some(
            (candidate) => identify(candidate).messageId === identify(message).messageId,
          )
        ) {
          try {
            await options.storage.remove(message);
          } catch {
            // Best effort: bootstrap reconciles the queue against storage.
          }
        }
        throw failure("enqueue", cause, message);
      }
    });
  };

  const enqueueMany = (messages: ReadonlyArray<Message>): Promise<void> =>
    serialize(async () => {
      if (!options.storage.writeMany) {
        throw new Error("This storage adapter does not support atomic outbox batches.");
      }
      try {
        await options.storage.writeMany(messages);
      } catch (cause) {
        throw failure("enqueue", cause);
      }
      for (const message of messages) bumpRevision(identify(message).messageId);
      setMessages([...currentMessages(), ...messages]);
    });

  // Browser tabs share durable storage. Read the authoritative snapshot under
  // the platform's lock; unlike native startup recovery, a deleted row must
  // disappear and another tab's edit must replace our cached payload.
  const reload = (): Promise<void> =>
    serialize(async () => {
      const result = await options.storage.load();
      if (result.errors.length > 0) {
        throw new AggregateError(result.errors, "Some queued messages could not be read.");
      }
      const current = currentMessages();
      const byId = new Map(current.map((message) => [identify(message).messageId, message]));
      const loaded = [...flattenThreadOutboxMessages(groupMessages(result.messages))];
      if (options.compare) loaded.sort(options.compare);
      const reconciled = loaded.map((message) => {
        const previous = byId.get(identify(message).messageId);
        return previous && (previous === message || options.equals?.(previous, message))
          ? previous
          : message;
      });
      if (
        reconciled.length === current.length &&
        reconciled.every((message, index) => message === current[index])
      )
        return;
      const nextIds = new Set(reconciled.map((message) => identify(message).messageId));
      for (const message of current) {
        if (!nextIds.has(identify(message).messageId)) bumpRevision(identify(message).messageId);
      }
      for (const message of reconciled) {
        if (message !== byId.get(identify(message).messageId))
          bumpRevision(identify(message).messageId);
      }
      setMessages(reconciled);
    });

  // Resolves once all pending mutations (including any in-flight enqueue
  // write) have settled, reporting whether the message is still queued. The
  // drain awaits this before dispatching so a message whose durable write
  // later fails can never have been delivered first.
  const confirmQueued = (message: Message): Promise<boolean> =>
    serialize(async () => currentMessages().some((candidate) => candidate === message));

  // A no-op once the message is gone, so a trailing editor flush cannot resurrect it.
  // `expectedRevision` makes it a compare-and-set, re-checked after the durable write
  // because an enqueue can publish during it; the winner is then rewritten here, so a
  // crash before its own write cannot leave stale state on disk.
  const updateCurrent = (
    messageId: MessageId,
    change: (current: Message) => Message,
    expectedRevision?: number,
    canUpdate?: () => boolean,
  ): Promise<boolean> =>
    serialize(async () => {
      const current = currentMessages().find(
        (candidate) => identify(candidate).messageId === messageId,
      );
      if (current === undefined) return false;
      const staleOrMissing = (): boolean =>
        !currentMessages().includes(current) ||
        canUpdate?.() === false ||
        (expectedRevision !== undefined && (revisions.get(messageId) ?? 0) !== expectedRevision);
      if (staleOrMissing()) {
        return false;
      }
      const message = change(current);
      try {
        if ((await options.storage.write(message)) === false) {
          setMessages(
            currentMessages().filter((candidate) => identify(candidate).messageId !== messageId),
          );
          bumpRevision(messageId);
          return false;
        }
      } catch (cause) {
        throw failure("update", cause, message);
      }
      if (staleOrMissing()) {
        const winner = currentMessages().find(
          (candidate) => identify(candidate).messageId === messageId,
        );
        if (winner !== undefined) {
          try {
            await options.storage.write(winner);
          } catch (cause) {
            throw failure("update", cause, message);
          }
        }
        return false;
      }
      bumpRevision(messageId);
      setMessages([
        ...currentMessages().filter((candidate) => identify(candidate).messageId !== messageId),
        message,
      ]);
      return true;
    });

  const update = (message: Message, expectedRevision?: number, canUpdate?: () => boolean) =>
    updateCurrent(identify(message).messageId, () => message, expectedRevision, canUpdate);

  // Bookkeeping such as uploaded attachment ids. `change` sees the message as it stands when this
  // mutation's turn comes, so amendments compose, and the revision stays put, so an edit saved
  // against it still lands. `null` leaves the message unchanged.
  const amend = (
    messageId: MessageId,
    change: (message: Message) => Message | null,
  ): Promise<boolean> =>
    serialize(async () => {
      const current = currentMessages().find(
        (candidate) => identify(candidate).messageId === messageId,
      );
      if (current === undefined) return false;
      const next = change(current);
      if (next === null) return false;
      const revision = revisions.get(messageId) ?? 0;
      try {
        if ((await options.storage.write(next)) === false) {
          setMessages(
            currentMessages().filter((candidate) => identify(candidate).messageId !== messageId),
          );
          bumpRevision(messageId);
          return false;
        }
      } catch (cause) {
        throw failure("update", cause, next);
      }
      // An enqueue publishes without waiting its turn; when one replaced the message during the
      // write, it wins and stays durable.
      if ((revisions.get(messageId) ?? 0) !== revision || !currentMessages().includes(current)) {
        const winner = currentMessages().find(
          (candidate) => identify(candidate).messageId === messageId,
        );
        if (winner !== undefined) {
          try {
            await options.storage.write(winner);
          } catch (cause) {
            throw failure("update", cause, winner);
          }
        }
        return false;
      }
      setMessages(currentMessages().map((candidate) => (candidate === current ? next : candidate)));
      return true;
    });

  // `expectedRevision` keeps an edit accepted after the caller decided to remove queued.
  // `canRemove` adds a live ownership check for state such as an open editor, which can
  // change without writing a new message revision.
  const remove = (
    message: Message,
    expectedRevision?: number,
    canRemove?: () => boolean,
  ): Promise<Message | null> =>
    serialize(async () => {
      const removalCanceled = (): boolean =>
        (expectedRevision !== undefined &&
          (revisions.get(identify(message).messageId) ?? 0) !== expectedRevision) ||
        canRemove?.() === false;
      if (removalCanceled()) {
        return null;
      }
      // The live payload may carry attachments an accepted update added after
      // the caller's snapshot; the caller releases files from what actually
      // leaves the queue.
      const removed =
        currentMessages().find(
          (candidate) => identify(candidate).messageId === identify(message).messageId,
        ) ?? message;
      try {
        await options.storage.remove(message);
      } catch (cause) {
        throw failure("remove", cause, message);
      }
      if (removalCanceled()) {
        // An enqueue or editor lock can win while storage removal is in
        // flight. Restore the live payload here, before any queued mutation
        // gets its turn, so this canceled removal is durable on its own.
        const winner = currentMessages().find(
          (candidate) => identify(candidate).messageId === identify(message).messageId,
        );
        if (winner !== undefined) {
          try {
            await options.storage.write(winner);
          } catch (cause) {
            throw failure("remove", cause, message);
          }
        }
        return null;
      }
      setMessages(
        currentMessages().filter(
          (candidate) => identify(candidate).messageId !== identify(message).messageId,
        ),
      );
      // Tombstone, not delete: a same-id retry restarting at revision 1 would
      // otherwise match a stale writer's expectedRevision from before the
      // removal (ABA).
      bumpRevision(identify(message).messageId);
      return removed;
    });

  const clearEnvironment = (environmentId: EnvironmentId): Promise<ReadonlyArray<Message>> => {
    // Enqueues publish before their serialized writes. Capture revisions now,
    // but wait for earlier mutations before reading messages: a message that
    // changes after this request must not enter the clear set.
    const revisionsAtRequest = new Map(revisions);
    return serialize(async () => {
      const persisted = await options.storage
        .load()
        .then((result) => {
          if (result.errors.length > 0) {
            throw new AggregateError(result.errors, "Some queued messages could not be read.");
          }
          return result.messages;
        })
        .catch((cause) => {
          throw failure("clear-environment-load", cause, undefined, environmentId);
        });
      const allMessages = flattenThreadOutboxMessages(
        groupMessages([...persisted, ...currentMessages()]),
      );
      const candidates = allMessages.filter(
        (message) =>
          identify(message).environmentId === environmentId &&
          (revisions.get(identify(message).messageId) ?? 0) ===
            (revisionsAtRequest.get(identify(message).messageId) ?? 0),
      );
      const candidateRevisions = new Map(
        candidates.map(
          (message) =>
            [identify(message).messageId, revisions.get(identify(message).messageId) ?? 0] as const,
        ),
      );
      const removedFromStorage = new Set<MessageId>();

      await Promise.all(
        candidates.map(async (message) => {
          try {
            await options.storage.remove(message);
            removedFromStorage.add(identify(message).messageId);
          } catch (cause) {
            warn(
              "[thread-outbox] failed to clear persisted message",
              failure("clear-environment-remove", cause, message),
            );
          }
        }),
      );

      // A same-id enqueue can publish while one of the removes above waits.
      // Put its payload back before the later serialized enqueue write runs.
      await Promise.all(
        candidates.map(async (message) => {
          if (
            !removedFromStorage.has(identify(message).messageId) ||
            (revisions.get(identify(message).messageId) ?? 0) ===
              candidateRevisions.get(identify(message).messageId)
          ) {
            return;
          }
          const retained = currentMessages().find(
            (candidate) => identify(candidate).messageId === identify(message).messageId,
          );
          if (retained === undefined) {
            return;
          }
          try {
            await options.storage.write(retained);
          } catch (cause) {
            warn(
              "[thread-outbox] failed to restore message retained during environment clear",
              failure("clear-environment-remove", cause, retained),
            );
          }
        }),
      );

      const removed = candidates.filter(
        (message) =>
          removedFromStorage.has(identify(message).messageId) &&
          (revisions.get(identify(message).messageId) ?? 0) ===
            candidateRevisions.get(identify(message).messageId),
      );
      const removedMessageIds = new Set(removed.map((message) => identify(message).messageId));
      const reconciledMessages = flattenThreadOutboxMessages(
        groupMessages([...allMessages, ...currentMessages()]),
      ).filter((message) => !removedMessageIds.has(identify(message).messageId));
      for (const message of removed) {
        bumpRevision(identify(message).messageId);
      }
      setMessages(reconciledMessages);
      // The caller releases these messages' attachment files; reporting what
      // was actually removed keeps the release set honest even when this
      // function's own load produced the messages.
      return removed;
    });
  };

  return {
    queuedMessagesByThreadKeyAtom,
    messagesAtom,
    serialize,
    load,
    reload,
    enqueue,
    enqueueMany,
    getSnapshot: currentMessages,
    subscribe: (listener: () => void) => options.registry.subscribe(messagesAtom, listener),
    confirmQueued,
    /** Current write revision for a queued message; input to update's CAS. */
    revisionOf: (messageId: MessageId): number => revisions.get(messageId) ?? 0,
    update,
    updateCurrent,
    amend,
    remove,
    clearEnvironment,
  };
}

export {
  SLOW_MESSAGE_DELAY_MS,
  ThreadOutboxIssue,
  deliveryNotice,
  threadOutboxCommandIssue,
  shouldRetryThreadOutboxDelivery,
  canQueueVoiceMessage,
  shouldRetryVoiceTranscription,
  threadOutboxRetryDelayMs,
  resolveThreadOutboxDeliveryAction,
  resolveThreadOutboxDispatchStep,
  resolveThreadOutboxFailureAction,
  type ThreadOutboxCommandStage,
  type ThreadOutboxFailureAction,
} from "./threadOutboxPolicy.ts";
