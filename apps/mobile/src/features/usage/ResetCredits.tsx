import { resetCreditFailureText } from "@supaterm/client-runtime/state/usage";
import { resetCreditChoices } from "@supaterm/shared/usageLimitsCopy";
import { useAtomValue } from "@effect/atom-react";
import { msg, T, useGT, useMessages } from "gt-react-native";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type {
  ProviderConsumeResetCreditInput,
  ProviderConsumeResetCreditOutcome,
  ServerProviderResetCredits,
} from "@supaterm/contracts/providerUsageLimits";
import { type ResetCreditChoice } from "@supaterm/shared/usageLimits";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useInlineConfirm } from "../../lib/useInlineConfirm";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

const OUTCOME_TEXT: Record<ProviderConsumeResetCreditOutcome, string> = {
  reset: msg("Reset applied. Your windows have cleared."),
  nothingToReset: msg("Nothing to reset right now."),
  noCredit: msg("No reset credit left."),
  alreadyRedeemed: msg("That credit was already redeemed."),
};

/**
 * Banked reset credits with a confirmed redeem action. Redeeming spends a
 * credit the provider granted the user, so it asks for a second tap rather
 * than firing on a bare tap.
 */
export function ResetCredits(props: {
  readonly environmentId: EnvironmentId;
  readonly input: ProviderConsumeResetCreditInput;
  readonly credits: ServerProviderResetCredits;
  readonly now: number;
  /** A smaller pill for the composer card. */
  readonly dense?: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, input, credits, now, dense = false } = props;
  const canManageProviders = useAtomValue(
    serverEnvironment.consumeResetCredit.permissionAtom(environmentId),
  );
  const consume = useAtomCommand(serverEnvironment.consumeResetCredit, {
    reportFailure: false,
  });
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const confirm = useInlineConfirm<string>();
  if (dense && credits.availableCount === 0 && status === null) return null;

  const choices = resetCreditChoices(credits, input, now, undefined, messages);
  const armedChoice = choices.find((choice) => choice.key === confirm.armed);

  const redeem = async (choice: ResetCreditChoice) => {
    if (busyKey !== null || !canManageProviders) return;
    setBusyKey(choice.key);
    setStatus(null);
    const result = await consume({ environmentId, input: choice.input });
    setBusyKey(null);
    if (result._tag === "Success") {
      setStatus(result.value.warning ?? messages(OUTCOME_TEXT[result.value.outcome]));
      return;
    }
    setStatus(resetCreditFailureText(result, messages));
  };

  return (
    <View className="gap-1">
      {choices.map((choice) => (
        <View key={choice.key} className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
          <Text className="text-xs tabular-nums text-foreground-tertiary">{choice.summary}</Text>
          {choice.availableCount > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busyKey !== null || !canManageProviders }}
              disabled={busyKey !== null || !canManageProviders}
              {...confirm.bind(choice.key, () => void redeem(choice))}
              className={
                dense
                  ? "rounded-full bg-subtle-strong px-2.5 py-1 disabled:opacity-[0.45]"
                  : "min-h-[44px] justify-center rounded-full bg-subtle-strong px-3 py-1.5 disabled:opacity-[0.45]"
              }
            >
              <Text
                className={
                  dense
                    ? "text-xs font-supaterm-medium text-foreground"
                    : "text-sm font-supaterm-medium text-foreground"
                }
              >
                {busyKey === choice.key
                  ? gt({ context: "a reset credit is being redeemed" })`Using…`
                  : confirm.armed === choice.key
                    ? gt`Confirm reset`
                    : choice.actionLabel}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ))}
      {!canManageProviders ? (
        <Text className="text-xs text-foreground-tertiary">
          <T>This connection cannot manage provider accounts.</T>
        </Text>
      ) : null}
      {armedChoice ? (
        <Text className="text-sm text-foreground-muted">{armedChoice.confirmDescription}</Text>
      ) : status ? (
        <Text className="text-sm text-foreground">{status}</Text>
      ) : null}
    </View>
  );
}
