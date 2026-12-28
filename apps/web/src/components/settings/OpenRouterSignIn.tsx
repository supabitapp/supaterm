import type { PreparedConnection } from "@supaterm/client-runtime/connection";
import {
  createOpenRouterSignIn,
  type OpenRouterSignInPhase,
} from "@supaterm/client-runtime/voice-input";
import { useGT, useMessages } from "gt-react";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import {
  getDocumentActivity,
  subscribeDocumentActivity,
  subscribeDocumentReturn,
} from "../../lib/documentActivity";
import { ensureLocalApi } from "../../localApi";
import { runEnvironmentSpeech } from "../../speech/runEnvironmentSpeech";
import { CLOUD_SPEECH_ICONS } from "@supaterm/client-runtime/provider-clients";
import { ProviderPackageIcon } from "../chat/ProviderPackageIcon";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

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
  const messages = useMessages();
  const [phase, setPhase] = useState<OpenRouterSignInPhase>({ kind: "idle" });
  const [signIn] = useState(() =>
    createOpenRouterSignIn({
      setPhase,
      run: (effect, signal) => runEnvironmentSpeech(effect, { signal }),
      open: (url) =>
        ensureLocalApi()
          .shell.openExternal(url)
          .then(
            () => "opened",
            () => (window.desktopBridge ? "failed" : "link"),
          ),
    }),
  );
  const visible = useSyncExternalStore(subscribeDocumentActivity, getDocumentActivity).visible;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Cancel the outstanding sign-in when its setup dialog closes.
  useEffect(() => signIn.cancel, [signIn]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Resume the browser sign-in on foreground or reconnection.
  useEffect(() => {
    if (phase.kind !== "waiting" || !prepared || !visible) return;
    let stop = signIn.watch(prepared, phase);
    const unsubscribe = subscribeDocumentReturn(() => {
      stop();
      stop = signIn.watch(prepared, phase);
    });
    return () => {
      unsubscribe();
      stop();
    };
  }, [signIn, phase, prepared, visible]);

  const error = phase.kind === "idle" && phase.error ? messages(phase.error) : null;
  const control =
    phase.kind === "code" ? (
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (prepared && !disabled) void signIn.finish(prepared, phase);
        }}
      >
        <Label htmlFor={codeId}>{gt`Code from OpenRouter`}</Label>
        <div className="flex gap-2">
          <Input
            id={codeId}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={phase.code}
            disabled={disabled || phase.finishing}
            onChange={(event) => setPhase({ ...phase, code: event.target.value })}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={disabled || phase.finishing || !phase.code.trim()}
          >
            {gt`Finish`}
          </Button>
        </div>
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
              onClick={() => prepared && void signIn.start(prepared, onStart())}
            >
              <ProviderPackageIcon
                icon={CLOUD_SPEECH_ICONS.openrouter}
                aria-hidden
                className="size-4"
              />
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
  return { reset: signIn.reset, control };
}

function OrPasteKey() {
  const gt = useGT();
  return (
    <p className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
      {gt`or paste an API key`}
    </p>
  );
}
