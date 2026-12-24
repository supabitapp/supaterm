import type { SupervisorConnectionState } from "@supaterm/client-runtime/connection";
import { enabledEnvironmentIds } from "@supaterm/client-runtime/state/connections";
import type { EnvironmentShellStatus } from "@supaterm/client-runtime/state/shell";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { diagnosticEnvironment, logDiagnostic } from "../lib/diagnosticLog";
import { appAtomRegistry } from "../state/atom-registry";
import { environmentShell } from "../state/shell";
import { environmentCatalog } from "./catalog";

const syncState = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const shell = get(environmentShell.stateValueAtom(id));
    return Option.isSome(shell.error) ? "failed" : shell.status;
  }),
);

const connections = Atom.make((get) =>
  Array.from(enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom)), (id) => {
    const result = get(environmentCatalog.stateAtom(id));
    return {
      id,
      state: AsyncResult.isSuccess(result) ? result.value : undefined,
      sync: get(syncState(id)),
    } as const;
  }),
);

function connectionEvent({ phase, stage }: SupervisorConnectionState) {
  if (phase === "blocked") return "connection.blocked";
  if (phase === "backoff") return "connection.failed";
  if (stage === "opening" || stage === "synchronizing") return "connection.stage";
  return "connection.state";
}

type SyncState = EnvironmentShellStatus | "failed";

function trackEnvironment(environment: number | undefined) {
  let previous: SupervisorConnectionState | undefined;
  let started: number | undefined;
  let previousSync: SyncState | undefined;
  return (state: SupervisorConnectionState | undefined, sync: SyncState) => {
    if (state && previous !== state) {
      previous = state;
      const { phase, stage, network, attempt, generation, retryAt, lastFailure } = state;
      const now = Date.now();
      if (phase === "connecting") started ??= now;
      const failure = phase === "blocked" || phase === "backoff" ? lastFailure : null;
      logDiagnostic(connectionEvent(state), {
        environment,
        phase,
        stage,
        network,
        attempt,
        generation,
        durationMs: started === undefined ? undefined : now - started,
        retryMs: retryAt === null ? undefined : Math.max(0, retryAt - now),
        reason: failure?.reason,
        cause: failure?.failureCause,
        hop: failure?.hop,
        route: failure?.via,
        code: failure?.httpStatus,
      });
      if (phase !== "connecting") started = undefined;
    }
    if (sync !== previousSync) {
      if (sync === "failed") logDiagnostic("sync.interrupted", { environment });
      if (sync === "live") logDiagnostic("sync.subscribed", { environment });
      previousSync = sync;
    }
  };
}

export function observeConnections() {
  let trackers = new Map<EnvironmentId, ReturnType<typeof trackEnvironment>>();
  return appAtomRegistry.subscribe(
    connections,
    (entries) => {
      trackers = new Map(
        entries.map(({ id, state, sync }) => {
          const track = trackers.get(id) ?? trackEnvironment(diagnosticEnvironment(id));
          track(state, sync);
          return [id, track];
        }),
      );
    },
    { immediate: true },
  );
}
