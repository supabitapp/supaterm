import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Stream from "effect/Stream";

export interface AppStateSource {
  readonly current: () => string | null | undefined;
  readonly onChange: (listener: (state: string) => void) => () => void;
}

export type ConnectionWakeup =
  | "application-active"
  | "application-resumed"
  | "application-background"
  | "network-changed"
  // Desktop: the machine woke from sleep or was unlocked.
  | "system-resumed";

export function isForegroundWakeup(reason: ConnectionWakeup): boolean {
  return (
    reason === "application-active" ||
    reason === "application-resumed" ||
    reason === "system-resumed"
  );
}

// A mobile resume leaves freshness to the supervisor's probe: a socket that answers it has
// delivered every earlier update, and a socket that fails it is replaced, which resubscribes.
export function shouldResubscribeAfterWakeup(reason: ConnectionWakeup): boolean {
  return reason === "application-active" || reason === "system-resumed";
}

export class ConnectionWakeups extends Context.Service<
  ConnectionWakeups,
  {
    readonly changes: Stream.Stream<ConnectionWakeup>;
    readonly isBackgrounded?: Effect.Effect<boolean>;
    /** Absent on web and desktop, which count as open for as long as they run. */
    readonly appState?: AppStateSource;
    /** Android stops the timers of a closed app. iOS keeps them until it suspends the app. */
    readonly timersStopWhenClosed?: boolean;
  }
>()("@supaterm/client-runtime/connection/wakeups/ConnectionWakeups") {}

const awaitAppState = (
  appState: AppStateSource | undefined,
  matches: (state: string | null | undefined) => boolean,
): Effect.Effect<void> =>
  appState === undefined
    ? Effect.never
    : Effect.callback<void>((resume) => {
        const check = (current: string | null | undefined) => {
          if (!matches(current)) return;
          stop();
          resume(Effect.void);
        };
        const stop = appState.onChange(check);
        check(appState.current());
        return Effect.sync(stop);
      });

export const isAppClosed = (state: string | null | undefined) => state === "background";

/** Ends once the app is in the background, at once if it is there already. Never on web and desktop. */
export const awaitAppClosed = (appState: AppStateSource | undefined) =>
  awaitAppState(appState, isAppClosed);

export const awaitAppOpened = (appState: AppStateSource | undefined) =>
  awaitAppState(appState, (state) => !isAppClosed(state));

const make = (service: ConnectionWakeups["Service"]) => ConnectionWakeups.of(service);

export const layer = (service: ConnectionWakeups["Service"]) =>
  Layer.succeed(ConnectionWakeups, make(service));
