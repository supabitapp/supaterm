import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  sessionGrantsScope,
  type AuthSessionState,
} from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { GuestShareListResult } from "@supaterm/contracts/guestShare";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { mSource, msg, type M } from "gt-i18n";

import { toServerClock } from "./clock.ts";
import type { EnvironmentPresentation } from "./connection/presentation.ts";
import { formatExpiresInLabel } from "./relativeTime.ts";

type GuestShare = GuestShareListResult["shares"][number];

export interface SharedThread extends GuestShare {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly canStop: boolean;
}

export interface UnreadSharedThreads {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly error: unknown;
  readonly retrying: boolean;
}

export interface SharedThreads {
  readonly threads: ReadonlyArray<SharedThread>;
  readonly unread: ReadonlyArray<UnreadSharedThreads>;
}

const linkEndMs = ({ environmentId, expiresAt }: SharedThread) =>
  expiresAt === undefined ? 0 : Date.parse(expiresAt) - toServerClock(environmentId, 0);

export function createSharedThreadsAtom(input: {
  readonly presentationsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, EnvironmentPresentation>>;
  readonly sessionStateAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<AsyncResult.AsyncResult<AuthSessionState, unknown>>;
  readonly guestShares: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: {};
  }) => Atom.Atom<AsyncResult.AsyncResult<GuestShareListResult, unknown>>;
}): (environmentIds: ReadonlyArray<EnvironmentId>) => Atom.Atom<SharedThreads> {
  const family = Atom.family((ids: string) =>
    Atom.make((get): SharedThreads => {
      const presentations = get(input.presentationsAtom);
      const threads: SharedThread[] = [];
      const unread: UnreadSharedThreads[] = [];
      for (const environmentId of JSON.parse(ids) as ReadonlyArray<EnvironmentId>) {
        const presentation = presentations.get(environmentId);
        if (
          presentation === undefined ||
          !presentation.entry.enabled ||
          presentation.connection.phase !== "connected" ||
          presentation.serverConfig?.environment.capabilities.guestShareList !== true
        ) {
          continue;
        }
        const session = get(input.sessionStateAtom(environmentId));
        if (
          !AsyncResult.isSuccess(session) ||
          !sessionGrantsScope(session.value, AuthOrchestrationReadScope)
        )
          continue;
        const { label } = presentation.entry.target;
        const result = get(input.guestShares({ environmentId, input: {} }));
        if (result._tag === "Failure") {
          unread.push({
            environmentId,
            label,
            error: Cause.squash(result.cause),
            retrying: result.waiting,
          });
          continue;
        }
        const canStop = sessionGrantsScope(session.value, AuthOrchestrationOperateScope);
        for (const share of AsyncResult.getOrElse(result, () => null)?.shares ?? []) {
          threads.push({
            ...share,
            key: `${environmentId}:${share.threadId}`,
            environmentId,
            environmentLabel: label,
            canStop,
          });
        }
      }
      threads.sort((left, right) => linkEndMs(right) - linkEndMs(left));
      return { threads, unread };
    }).pipe(Atom.withLabel(`client:shared-threads:${ids}`)),
  );
  return (environmentIds) => family(JSON.stringify(environmentIds));
}

export const guestLinkStatus = (resolve: M = mSource): string => resolve(msg("Share link active"));

export function guestLinkEnd(
  environmentId: EnvironmentId,
  expiresAt: string | undefined,
  nowMs: number,
  resolve: M = mSource,
): string | null {
  if (expiresAt === undefined) return null;
  const minute = 60_000;
  const endMs = Date.parse(expiresAt);
  const minutesLeft = Math.ceil((endMs - toServerClock(environmentId, nowMs)) / minute);
  return formatExpiresInLabel(expiresAt, endMs - minutesLeft * minute, resolve);
}

export function sharedThreadLine(
  thread: SharedThread,
  named: boolean,
  nowMs: number,
  resolve: M = mSource,
): string {
  const status =
    guestLinkEnd(thread.environmentId, thread.expiresAt, nowMs, resolve) ??
    guestLinkStatus(resolve);
  return named ? `${thread.environmentLabel} · ${status}` : status;
}

export function sharedThreadDetails(
  thread: SharedThread,
  nowMs: number,
  resolve: M = mSource,
): string {
  const end = guestLinkEnd(thread.environmentId, thread.expiresAt, nowMs, resolve);
  return [guestLinkStatus(resolve), thread.environmentLabel, end]
    .filter((part) => part !== null)
    .join("\n");
}
