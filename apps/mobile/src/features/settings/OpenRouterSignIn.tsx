import type { PreparedConnection } from "@supaterm/client-runtime/connection";
import {
  finishOpenRouterSignIn,
  waitForOpenRouterSignIn,
  isOpenRouterSignInError,
  startOpenRouterSignIn,
} from "@supaterm/client-runtime/voice-input";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { useAppActive } from "../../lib/appState";
import { View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { runSpeech } from "../voice-input/voiceDestination";

type Phase =
  | { readonly kind: "idle" }
  | { readonly kind: "starting" }
  | { readonly kind: "waiting"; readonly state: string; readonly complete: () => void }
  | { readonly kind: "code"; readonly state: string; readonly complete: () => void };

export function useOpenRouterSignIn({
  prepared,
  disabled,
  onStart,
}: {
  readonly prepared: PreparedConnection | null;
  readonly disabled: boolean;
  readonly onStart: () => () => void;
}) {
  const gt = useGT();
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
    const signIn = await runSpeech(startOpenRouterSignIn(prepared), attempt.signal).catch(
      () => null,
    );
    if (attempt.signal.aborted) return;
    const opened =
      signIn !== null && (await tryOpenExternalUrl(signIn.authorizationUrl, "provider-auth"));
    if (attempt.signal.aborted) return;
    if (!signIn || !opened) {
      setError(gt`Couldn’t start signing in with OpenRouter. Try again.`);
      setPhase({ kind: "idle" });
      return;
    }
    setPhase({ kind: signIn.pasteCode ? "code" : "waiting", state: signIn.state, complete });
  };

  const visible = useAppActive();
  const waitingFor = phase.kind === "waiting" ? phase : null;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- OpenRouter finishes in the browser; returning to the app is when the sign-in may have finished.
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
    void runSpeech(waitForOpenRouterSignIn(prepared, waitingFor.state), signal).then(finish, () =>
      finish("unavailable"),
    );
    return () => controller.abort();
  }, [waitingFor, prepared, gt, visible]);

  const finish = async (state: string) => {
    setError("");
    const signal = active.current?.signal;
    if (!prepared || phase.kind !== "code" || !signal || signal.aborted) return;
    setFinishing(true);
    try {
      await runSpeech(finishOpenRouterSignIn(prepared, state, code.trim()), signal);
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

  const control = (
    <View className="gap-3">
      <Text
        textRole="footnote"
        className="text-foreground-muted"
      >{gt`Signing in replaces any saved key. Anyone with dictation access to this environment can bill your OpenRouter account.`}</Text>
      {phase.kind === "code" ? (
        <>
          <AppTextInput
            editable={!disabled && !finishing}
            accessibilityLabel={gt`Code from OpenRouter`}
            placeholder={gt`Code from OpenRouter`}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            className="rounded-lg border border-border-subtle px-3 py-2 text-foreground"
            value={code}
            onChangeText={setCode}
          />
          <Button
            label={gt`Finish`}
            size="compact"
            disabled={disabled || finishing || !code.trim()}
            onPress={() => void finish(phase.state)}
          />
        </>
      ) : (
        <Button
          label={phase.kind === "waiting" ? gt`Sign in again` : gt`Sign in with OpenRouter`}
          tone="contrast"
          size="compact"
          disabled={disabled || phase.kind === "starting"}
          onPress={() => void start()}
        />
      )}
      {phase.kind === "waiting" && (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Finish signing in on OpenRouter, then come back here.`}
        </Text>
      )}
      {error ? (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {error}
        </Text>
      ) : null}
      <View className="flex-row items-center gap-3">
        <View className="h-px flex-1 bg-border-subtle" />
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`or paste an API key`}
        </Text>
        <View className="h-px flex-1 bg-border-subtle" />
      </View>
    </View>
  );
  return { reset, control };
}
