import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ProjectReadFileResult } from "@supaterm/contracts/project";
import {
  SUPATERM_PROJECT_FILE_NAME,
  type SupatermProjectFile,
} from "@supaterm/contracts/supatermProjectFile";
import { parseSupatermProjectFile } from "@supaterm/shared/supatermProjectFile";
import {
  executeAtomQuery,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { shouldRetryThreadOutboxDelivery } from "@supaterm/client-runtime/thread-outbox";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import {
  getProjectFileQueryAtom,
  resolveProjectFileQueryData,
} from "~/components/files/projectFilesQueryState";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentPresentations } from "~/state/presentation";
import { OutboxCommandError } from "~/state/threadOutboxDelivery";

function toSupatermProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  result: ProjectReadFileResult | null,
): SupatermProjectFile | null {
  const data = resolveProjectFileQueryData(
    environmentId,
    workspaceRoot,
    SUPATERM_PROJECT_FILE_NAME,
    result,
  );
  if (data === null || data.exists === false || data.truncated) return null;
  return parseSupatermProjectFile(data.contents);
}

// Matches the destination read bound used when a draft changes project or machine.
const REFRESH_WAIT_MS = 5_000;

/**
 * Imperative counterpart to `useSupatermProjectFileState`, with optimistic writes overlaid as
 * `useProjectFileQuery` renders them. Missing, truncated, or invalid files resolve to null. Without
 * a `signal` an offline machine's file comes from cache at once; with one the read waits for the
 * machine until the signal aborts.
 */
export async function readSupatermProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  signal?: AbortSignal,
): Promise<SupatermProjectFile | null> {
  const query = getProjectFileQueryAtom(environmentId, workspaceRoot, SUPATERM_PROJECT_FILE_NAME);
  const connected =
    appAtomRegistry.get(environmentPresentations.presentationAtom(environmentId))?.connection
      .phase === "connected";
  // Opening a new offline thread must not wait on a filesystem RPC. Reuse any
  // cached project defaults; otherwise the normal project/server defaults apply.
  if (!connected && signal === undefined) {
    return toSupatermProjectFile(
      environmentId,
      workspaceRoot,
      AsyncResult.getOrElse(appAtomRegistry.get(query), () => null),
    );
  }
  const current = appAtomRegistry.get(query);
  // A refresh that fails, or stalls on a reconnecting host, keeps the last file read.
  const lastRead = Option.getOrNull(AsyncResult.value(current));
  const refreshWait = AbortSignal.timeout(REFRESH_WAIT_MS);
  const result = await executeAtomQuery(appAtomRegistry, query, {
    // This read settles on a cached failure and unmounts before revalidate-on-mount can retry it.
    refresh: AsyncResult.isFailure(current) && !current.waiting,
    reportDefect: false,
    reportFailure: false,
    signal:
      lastRead === null ? signal : AbortSignal.any(signal ? [signal, refreshWait] : [refreshWait]),
  });
  return toSupatermProjectFile(
    environmentId,
    workspaceRoot,
    result._tag === "Success" ? result.value : lastRead,
  );
}

const DELIVERY_READ_TIMEOUT_MS = 15_000;

/**
 * The project file for a queued message. A lost connection throws so delivery retries, because a
 * missing answer would read as a project without defaults.
 */
export async function readSupatermProjectFileForDelivery(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): Promise<SupatermProjectFile | null> {
  const result = await executeAtomQuery(
    appAtomRegistry,
    getProjectFileQueryAtom(environmentId, workspaceRoot, SUPATERM_PROJECT_FILE_NAME),
    {
      refresh: true,
      reportDefect: false,
      reportFailure: false,
      signal: AbortSignal.timeout(DELIVERY_READ_TIMEOUT_MS),
    },
  );
  if (result._tag === "Success")
    return toSupatermProjectFile(environmentId, workspaceRoot, result.value);
  if (isAtomCommandInterrupted(result)) throw new OutboxCommandError({ issue: "interrupted" });
  const error = squashAtomCommandFailure(result);
  if (shouldRetryThreadOutboxDelivery(error)) throw error;
  return null;
}

/** The project's settled supaterm.json, or `undefined` while none has loaded or a refresh is in flight. */
export function peekSupatermProjectFile(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): SupatermProjectFile | null | undefined {
  const result = appAtomRegistry.get(
    getProjectFileQueryAtom(environmentId, workspaceRoot, SUPATERM_PROJECT_FILE_NAME),
  );
  return AsyncResult.isSuccess(result) && !result.waiting
    ? toSupatermProjectFile(environmentId, workspaceRoot, result.value)
    : undefined;
}
