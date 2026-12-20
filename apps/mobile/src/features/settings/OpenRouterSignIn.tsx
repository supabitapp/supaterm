import type { PreparedConnection } from "@supaterm/client-runtime/connection";
import {
  createOpenRouterSignIn,
  type OpenRouterSignInPhase,
} from "@supaterm/client-runtime/voice-input";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { useAppActive } from "../../lib/appState";
import { View } from "react-native";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { runSpeech } from "../voice-input/voiceDestination";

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
  const messages = useMessages();
  const [phase, setPhase] = useState<OpenRouterSignInPhase>({ kind: "idle" });
  const [signIn] = useState(() =>
    createOpenRouterSignIn({
      setPhase,
      run: runSpeech,
      open: async (url) => ((await tryOpenExternalUrl(url, "provider-auth")) ? "opened" : "failed"),
    }),
  );
  const visible = useAppActive();
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Cancel the outstanding sign-in when its setup dialog closes.
  useEffect(() => signIn.cancel, [signIn]);
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- Resume the browser sign-in on foreground or reconnection.
  useEffect(() => {
    if (phase.kind === "waiting" && prepared && visible) return signIn.watch(prepared, phase);
  }, [signIn, phase, prepared, visible]);

  const error = phase.kind === "idle" && phase.error ? messages(phase.error) : null;
  const control = (
    <View className="gap-3">
      <Text
        textRole="footnote"
        className="text-foreground-muted"
      >{gt`Signing in replaces any saved key. Anyone with dictation access to this environment can bill your OpenRouter account.`}</Text>
      {phase.kind === "code" ? (
        <>
          <AppTextInput
            editable={!disabled && !phase.finishing}
            accessibilityLabel={gt`Code from OpenRouter`}
            placeholder={gt`Code from OpenRouter`}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            className="rounded-lg border border-border-subtle px-3 py-2 text-foreground"
            value={phase.code}
            onChangeText={(code) => setPhase({ ...phase, code })}
          />
          <Button
            label={gt`Finish`}
            size="compact"
            disabled={disabled || phase.finishing || !phase.code.trim()}
            onPress={() => prepared && void signIn.finish(prepared, phase)}
          />
        </>
      ) : (
        <Button
          label={phase.kind === "waiting" ? gt`Sign in again` : gt`Sign in with OpenRouter`}
          tone="contrast"
          size="compact"
          disabled={disabled || phase.kind === "starting"}
          onPress={() => prepared && void signIn.start(prepared, onStart())}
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
  return { reset: signIn.reset, control };
}
