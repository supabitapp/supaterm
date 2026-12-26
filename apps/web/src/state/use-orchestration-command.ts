import type {
  AtomCommand,
  AtomCommandOptions,
  AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  EnvironmentAuthorizationError,
} from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { readEnvironmentScope, readEnvironmentScopeDenied } from "./session";
import { useAtomCommand } from "./use-atom-command";
import { type M, msg, useMessages } from "gt-react";

const ORCHESTRATION_OPERATE_DENIED_MESSAGE = msg(
  "This connection cannot change threads or projects.",
);

// Module scope: React Compiler cannot reorder an inline arrow used as a parameter default.
function hasLiveOperateGrant(environmentId: EnvironmentId): boolean {
  return readEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
}

/**
 * The check for settle, snooze and their undo, which queue while the environment is offline:
 * allowed until the host has answered without the scope. The server checks again when it syncs.
 */
export function threadTriagePermitted(environmentId: EnvironmentId): boolean {
  return !readEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
}

export function orchestrationOperateDenied(m: M) {
  return new EnvironmentAuthorizationError({
    requiredScope: AuthOrchestrationOperateScope,
    message: m(ORCHESTRATION_OPERATE_DENIED_MESSAGE),
  });
}

/** `permitted` runs on every call, like the default operate check it replaces. */
export function useOrchestrationCommand<W extends { readonly environmentId: EnvironmentId }, A, E>(
  command: AtomCommand<W, A, E>,
  options?: string | AtomCommandOptions,
  permitted: (environmentId: EnvironmentId) => boolean = hasLiveOperateGrant,
): (value: W) => Promise<AtomCommandResult<A, E | EnvironmentAuthorizationError>> {
  const m = useMessages();
  const run = useAtomCommand(command, options);
  return async (value: W): Promise<AtomCommandResult<A, E | EnvironmentAuthorizationError>> => {
    if (!permitted(value.environmentId)) {
      return AsyncResult.failure(Cause.fail(orchestrationOperateDenied(m)));
    }
    return run(value);
  };
}
