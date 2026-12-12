import { createTerminalEnvironmentAtoms } from "@supaterm/client-runtime/state/terminal";
import { AuthTerminalReadScope, type EnvironmentId } from "@supaterm/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSession, sessionHasScope } from "./session";

export const terminalEnvironment = createTerminalEnvironmentAtoms(connectionAtomRuntime);

export const runningTerminalCountsAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get) => {
    if (environmentId === null) return null;
    const session = get(environmentSession.sessionStateAtom(environmentId));
    if (!sessionHasScope(session, AuthTerminalReadScope)) return null;
    const metadata = get(terminalEnvironment.metadata({ environmentId, input: null }));
    if (!AsyncResult.isSuccess(metadata)) return null;
    const counts = new Map<string, number>();
    for (const terminal of metadata.value) {
      if (terminal.hasRunningSubprocess) {
        counts.set(terminal.threadId, (counts.get(terminal.threadId) ?? 0) + 1);
      }
    }
    return counts;
  }),
);
