import { expect, it } from "@effect/vitest";
import * as HostProcess from "@supaterm/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import * as Exit from "effect/Exit";
import * as ElectronApp from "../electron/ElectronApp.ts";
import { make, type DesktopOpenEvent } from "./DesktopOpenEvents.ts";

const HOSTED_THREAD_LINK = "https://app.supaterm.com/env-1/thread-1#at=https://box.test:4433";
const PAIR_LINK = "supaterm://pair?pairingUrl=https%3A%2F%2Fvps.example.com%2F%23token%3Dabc";

it.effect("captures supported OS events synchronously and drains them in arrival order", () =>
  Effect.gen(function* () {
    const listeners = new Map<string, (...args: readonly unknown[]) => void>();
    const app = {
      on: (name: string, listener: (...args: readonly unknown[]) => void) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            listeners.set(name, listener);
          }),
          () =>
            Effect.sync(() => {
              listeners.delete(name);
            }),
        ).pipe(Effect.asVoid),
    } as unknown as ElectronApp.ElectronApp["Service"];
    const scope = yield* Scope.make();
    const events = yield* make(false).pipe(
      Effect.provideService(Scope.Scope, scope),
      Effect.provideService(ElectronApp.ElectronApp, app),
      Effect.provideService(HostProcess.Platform, "darwin"),
    );
    let prevented = 0;
    const event = {
      preventDefault: () => {
        prevented++;
      },
    };
    listeners.get("open-file")!(event, "/tmp/first.html");
    listeners.get("open-url")!(event, "supaterm://new?prompt=hello");
    listeners.get("open-url")!(event, PAIR_LINK);
    listeners.get("open-url")!(event, "supaterm://pair");
    const launch = { stageLabel: null, execPath: "/tmp/supaterm" };
    listeners.get("second-instance")!({}, ["supaterm", "https://example.com/last"], "/tmp", launch);
    listeners.get("open-url")!(event, "mailto:ignored@example.com");
    const browsing = "NSUserActivityTypeBrowsingWeb";
    listeners.get("continue-activity")!(event, browsing, {}, { webpageURL: HOSTED_THREAD_LINK });
    listeners.get("continue-activity")!(
      event,
      browsing,
      {},
      { webpageURL: "https://example.com/" },
    );
    listeners.get("continue-activity")!(event, "com.example.handoff", {}, {});
    expect(prevented).toBe(4);
    const received: DesktopOpenEvent[] = [];
    yield* events
      .subscribe((entry) => received.push(entry))
      .pipe(Effect.provideService(Scope.Scope, scope));
    expect(received).toEqual([
      { type: "file", path: "/tmp/first.html" },
      { type: "url", url: "supaterm://new?prompt=hello" },
      { type: "url", url: PAIR_LINK },
      {
        type: "second-instance",
        argv: ["supaterm", "https://example.com/last"],
        additionalData: launch,
      },
      { type: "url", url: HOSTED_THREAD_LINK },
    ]);
    listeners.get("open-url")!(event, "https://example.com/live");
    expect(received.at(-1)).toEqual({ type: "url", url: "https://example.com/live" });
    yield* Scope.close(scope, Exit.void);
    expect(listeners.size).toBe(0);
  }),
);
