import type { PreparedConnection } from "@supaterm/client-runtime/connection";
import {
  finishOpenRouterSignIn,
  getOpenRouterSignInStatus,
  isOpenRouterSignInError,
  startOpenRouterSignIn,
} from "@supaterm/client-runtime/voice-input";
import { useGT } from "gt-react";
import { useEffect, useId, useRef, useState } from "react";
import { ensureLocalApi } from "../../localApi";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { openRouterIcon } from "@supaterm/client-runtime/provider-clients";
import { ProviderPackageIcon } from "../chat/ProviderPackageIcon";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "starting" }
  | { readonly kind: "waiting"; readonly state: string; readonly complete: () => void }
  | { readonly kind: "code"; readonly state: string; readonly complete: () => void };

export function OpenRouterSignIn({
  prepared,
  disabled,
  onStart,
}: {
  readonly prepared: PreparedConnection;
  readonly disabled?: boolean;
  readonly onStart: () => () => void;
}) {
  const gt = useGT();
  const codeId = useId();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [finishing, setFinishing] = useState(false);
  const active = useRef<AbortController | null>(null);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Cancel an outstanding sign-in request when its setup dialog closes.
  useEffect(() => () => active.current?.abort(), []);

  const start = async () => {
    const attempt = new AbortController();
    active.current = attempt;
    const complete = onStart();
    setCode("");
    setError("");
    setPhase({ kind: "starting" });
    try {
      const signIn = await runEnvironmentSpeech(startOpenRouterSignIn(prepared), {
        signal: attempt.signal,
      });
      if (attempt.signal.aborted) return;
      await ensureLocalApi().shell.openExternal(signIn.authorizationUrl);
      setPhase({ kind: signIn.pasteCode ? "code" : "waiting", state: signIn.state, complete });
    } catch {
      setError(gt`Couldn’t start signing in with OpenRouter. Try again.`);
      setPhase({ kind: "idle" });
    }
  };

  const waitingFor = phase.kind === "waiting" ? phase : null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- OpenRouter finishes in another tab or the system browser; coming back is when the sign-in may have finished.
  useEffect(() => {
    if (waitingFor === null) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checking = false;
    const check = () => {
      if (checking || document.visibilityState !== "visible") return;
      checking = true;
      void runEnvironmentSpeech(getOpenRouterSignInStatus(prepared, waitingFor.state)).then(
        ({ status }) => {
          checking = false;
          if (disposed) return;
          if (status === "signed-in") return waitingFor.complete();
          if (status === "pending") {
            clearTimeout(timer);
            timer = setTimeout(check, 2000);
            return;
          }
          setError(
            status === "rejected"
              ? gt`OpenRouter didn’t accept this sign-in. Sign in again.`
              : status === "unavailable"
                ? gt`Couldn’t reach OpenRouter. Try again.`
                : gt`This OpenRouter sign-in expired. Sign in again.`,
          );
          setPhase({ kind: "idle" });
        },
        () => {
          checking = false;
          if (disposed) return;
          setError(gt`Couldn’t reach OpenRouter. Try again.`);
          setPhase({ kind: "idle" });
        },
      );
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [waitingFor, prepared, gt]);

  const finish = async (state: string) => {
    setError("");
    const signal = active.current?.signal;
    if (phase.kind !== "code" || !signal || signal.aborted) return;
    setFinishing(true);
    try {
      await runEnvironmentSpeech(finishOpenRouterSignIn(prepared, state, code.trim()), { signal });
      if (!signal.aborted) phase.complete();
    } catch (cause) {
      setPhase({ kind: "idle" });
      const reason = isOpenRouterSignInError(cause) ? cause.reason : "unavailable";
      setError(
        reason === "rejected"
          ? gt`OpenRouter didn’t accept this code. Sign in again.`
          : reason === "expired"
            ? gt`This OpenRouter sign-in expired. Sign in again.`
            : gt`Couldn’t reach OpenRouter. Try again.`,
      );
    }
    setFinishing(false);
  };

  if (phase.kind === "code")
    return (
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled && !finishing && code.trim()) void finish(phase.state);
        }}
      >
        <Label htmlFor={codeId}>{gt`Code from OpenRouter`}</Label>
        <div className="flex gap-2">
          <Input
            id={codeId}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={code}
            disabled={disabled || finishing}
            onChange={(event) => setCode(event.target.value)}
          />
          <Button type="submit" variant="outline" disabled={disabled || finishing || !code.trim()}>
            {gt`Finish`}
          </Button>
        </div>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <OrPasteKey />
      </form>
    );

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Button
          type="button"
          variant="outline"
          disabled={disabled || phase.kind === "starting"}
          onClick={() => void start()}
        >
          <ProviderPackageIcon icon={openRouterIcon} aria-hidden className="size-4" />
          {phase.kind === "waiting" ? gt`Sign in again` : gt`Sign in with OpenRouter`}
        </Button>
        {phase.kind === "waiting" && (
          <p className="text-sm text-muted-foreground" role="status">
            {gt`Finish signing in on OpenRouter, then come back here.`}
          </p>
        )}
      </div>
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <OrPasteKey />
    </div>
  );
}

function OrPasteKey() {
  const gt = useGT();
  return (
    <p className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
      {gt`or paste an API key`}
    </p>
  );
}
