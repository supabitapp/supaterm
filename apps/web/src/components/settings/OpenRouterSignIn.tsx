import type { PreparedConnection } from "@supaterm/client-runtime/connection";
import {
  finishOpenRouterSignIn,
  waitForOpenRouterSignIn,
  isOpenRouterSignInError,
  startOpenRouterSignIn,
} from "@supaterm/client-runtime/voice-input";
import { useGT } from "gt-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { getDocumentActivity, subscribeDocumentActivity } from "../../lib/documentActivity";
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
  | {
      readonly kind: "link";
      readonly url: string;
      readonly next: Extract<Phase, { kind: "waiting" | "code" }>;
    }
  | { readonly kind: "waiting"; readonly state: string; readonly complete: () => void }
  | { readonly kind: "code"; readonly state: string; readonly complete: () => void };

export function useOpenRouterSignIn({
  prepared,
  disabled,
  onStart,
}: {
  readonly prepared: PreparedConnection | null;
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

  const reset = () => {
    active.current?.abort();
    setPhase({ kind: "idle" });
    setCode("");
    setError("");
    setFinishing(false);
  };

  const start = async () => {
    if (!prepared) return;
    active.current?.abort();
    const attempt = new AbortController();
    active.current = attempt;
    const complete = onStart();
    setCode("");
    setError("");
    setPhase({ kind: "starting" });
    const signIn = await runEnvironmentSpeech(startOpenRouterSignIn(prepared), {
      signal: attempt.signal,
    }).catch(() => null);
    if (attempt.signal.aborted) return;
    const opened =
      signIn &&
      (await ensureLocalApi()
        .shell.openExternal(signIn.authorizationUrl)
        .then(
          () => true,
          () => false,
        ));
    if (attempt.signal.aborted) return;
    if (!signIn || (!opened && window.desktopBridge)) {
      setError(gt`Couldn’t start signing in with OpenRouter. Try again.`);
      setPhase({ kind: "idle" });
      return;
    }
    const next = {
      kind: signIn.pasteCode ? "code" : "waiting",
      state: signIn.state,
      complete,
    } as const;
    setPhase(opened ? next : { kind: "link", url: signIn.authorizationUrl, next });
  };

  const visible = useSyncExternalStore(subscribeDocumentActivity, getDocumentActivity).visible;
  const waitingFor = phase.kind === "waiting" ? phase : null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- OpenRouter finishes in another tab or the system browser; coming back is when the sign-in may have finished.
  useEffect(() => {
    if (waitingFor === null || !prepared || !visible) return;
    const controller = new AbortController();
    const { signal } = controller;
    const finish = (status: string) => {
      if (signal.aborted) return;
      if (status === "signed-in") return waitingFor.complete();
      setError(
        status === "rejected"
          ? gt`OpenRouter didn’t accept this sign-in. Sign in again.`
          : status === "expired"
            ? gt`This OpenRouter sign-in expired. Sign in again.`
            : gt`Couldn’t reach OpenRouter. Try again.`,
      );
      setPhase({ kind: "idle" });
    };
    void runEnvironmentSpeech(waitForOpenRouterSignIn(prepared, waitingFor.state), { signal }).then(
      finish,
      () => finish("unavailable"),
    );
    return () => controller.abort();
  }, [waitingFor, prepared, gt, visible]);

  const finish = async (state: string) => {
    setError("");
    const signal = active.current?.signal;
    if (!prepared || phase.kind !== "code" || !signal || signal.aborted) return;
    setFinishing(true);
    try {
      await runEnvironmentSpeech(finishOpenRouterSignIn(prepared, state, code.trim()), { signal });
      if (!signal.aborted) phase.complete();
    } catch (cause) {
      if (signal.aborted) return;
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

  const control =
    phase.kind === "code" ? (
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
    ) : (
      <div className="grid gap-3">
        <p className="text-sm text-muted-foreground">{gt`Signing in replaces any saved key. Anyone with dictation access to this environment can bill your OpenRouter account.`}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {phase.kind === "link" ? (
            <Button
              variant="outline"
              render={<a href={phase.url} target="_blank" rel="noreferrer noopener" />}
              onClick={() => setPhase(phase.next)}
            >
              {gt`Continue to OpenRouter`}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              disabled={disabled || phase.kind === "starting"}
              onClick={() => void start()}
            >
              <ProviderPackageIcon icon={openRouterIcon} aria-hidden className="size-4" />
              {phase.kind === "waiting" ? gt`Sign in again` : gt`Sign in with OpenRouter`}
            </Button>
          )}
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
  return { control, reset };
}

function OrPasteKey() {
  const gt = useGT();
  return (
    <p className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
      {gt`or paste an API key`}
    </p>
  );
}
