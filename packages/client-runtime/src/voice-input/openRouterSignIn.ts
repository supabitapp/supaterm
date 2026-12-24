import type { OpenRouterSignInError } from "@supaterm/contracts/speech";
import type * as Effect from "effect/Effect";
import type * as HttpClient from "effect/http/HttpClient";
import { msg } from "gt-i18n";

import type { PreparedConnection } from "../connection/model.ts";
import {
  finishOpenRouterSignIn,
  isOpenRouterSignInError,
  startOpenRouterSignIn,
  waitForOpenRouterSignIn,
} from "./environment.ts";

type Attempt = { readonly state: string; readonly complete: () => void };
type Waiting = Attempt & { readonly kind: "waiting" };
type PasteCode = Attempt & {
  readonly kind: "code";
  readonly code: string;
  readonly finishing: boolean;
};

export type OpenRouterSignInPhase =
  | { readonly kind: "idle"; readonly error?: string }
  | { readonly kind: "starting" }
  | { readonly kind: "link"; readonly url: string; readonly next: Waiting | PasteCode }
  | Waiting
  | PasteCode;

export function createOpenRouterSignIn({
  run,
  open,
  setPhase,
}: {
  run: <A, E>(
    effect: Effect.Effect<A, E, HttpClient.HttpClient>,
    signal: AbortSignal,
  ) => Promise<A>;
  open: (url: string) => Promise<"opened" | "link" | "failed">;
  setPhase: (phase: OpenRouterSignInPhase) => void;
}) {
  let active: AbortController | undefined;
  const cancel = () => active?.abort();
  const reset = () => {
    cancel();
    setPhase({ kind: "idle" });
  };

  const fail = (reason: OpenRouterSignInError["reason"], phase: Waiting | PasteCode) =>
    setPhase({
      kind: "idle",
      error:
        reason === "expired"
          ? msg("This OpenRouter sign-in expired. Sign in again.")
          : reason === "unavailable"
            ? msg("Couldn’t reach OpenRouter. Try again.")
            : phase.kind === "code"
              ? msg("OpenRouter didn’t accept this code. Sign in again.")
              : msg("OpenRouter didn’t accept this sign-in. Sign in again."),
    });

  const start = async (prepared: PreparedConnection, complete: () => void) => {
    cancel();
    active = new AbortController();
    const { signal } = active;
    setPhase({ kind: "starting" });
    const signIn = await run(startOpenRouterSignIn(prepared), signal).catch(() => null);
    if (signal.aborted) return;
    const opened = signIn && (await open(signIn.authorizationUrl));
    if (signal.aborted) return;
    if (!signIn || opened === "failed") {
      setPhase({
        kind: "idle",
        error: msg("Couldn’t start signing in with OpenRouter. Try again."),
      });
      return;
    }
    const next: Waiting | PasteCode = signIn.pasteCode
      ? { kind: "code", state: signIn.state, complete, code: "", finishing: false }
      : { kind: "waiting", state: signIn.state, complete };
    setPhase(opened === "link" ? { kind: "link", url: signIn.authorizationUrl, next } : next);
  };

  const watch = (prepared: PreparedConnection, phase: Waiting) => {
    const controller = new AbortController();
    const { signal } = controller;
    const attempt = active;
    void run(waitForOpenRouterSignIn(prepared, phase.state), signal)
      .catch(() => "unavailable" as const)
      .then((status) => {
        if (signal.aborted || attempt?.signal.aborted || status === "pending") return;
        if (status === "signed-in") phase.complete();
        else fail(status, phase);
      });
    return () => controller.abort();
  };

  const finish = async (prepared: PreparedConnection, phase: PasteCode) => {
    const signal = active?.signal;
    if (!signal || signal.aborted || phase.finishing || !phase.code.trim()) return;
    setPhase({ ...phase, finishing: true });
    try {
      await run(finishOpenRouterSignIn(prepared, phase.state, phase.code.trim()), signal);
    } catch (cause) {
      if (!signal.aborted)
        fail(isOpenRouterSignInError(cause) ? cause.reason : "unavailable", phase);
      return;
    }
    if (!signal.aborted) phase.complete();
  };
  return { start, watch, finish, reset, cancel };
}
