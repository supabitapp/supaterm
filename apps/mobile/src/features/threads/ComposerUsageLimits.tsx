import { ledgerSourceLabel } from "@supaterm/shared/usageLimitsCopy";
import { providerClients } from "@supaterm/client-runtime/provider-clients";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { UsageLimitsReport } from "@supaterm/contracts/providerUsageLimits";
import { Pressable, ScrollView, View, Text } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { ResetCredits } from "../usage/ResetCredits";
import { AccountLimits } from "../usage/UsageLimitsSection";
import { useGT } from "gt-react-native";

export function ComposerUsageLimits({
  report,
  environmentId,
  maxHeight,
  onClose,
}: {
  readonly report: UsageLimitsReport;
  readonly environmentId: EnvironmentId;
  readonly maxHeight: number;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const now = Date.parse(report.createdAt);
  const close = (
    <Pressable
      accessibilityLabel={gt`Dismiss usage limits`}
      accessibilityRole="button"
      hitSlop={12}
      onPress={onClose}
      className="-me-1 p-1 active:opacity-60"
    >
      <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" type="monochrome" />
    </Pressable>
  );
  return (
    <View className="overflow-hidden rounded-[20px] border-continuous bg-card">
      <ScrollView bounces={false} showsVerticalScrollIndicator={false} style={{ maxHeight }}>
        {report.notices.map((notice, index) => (
          <View key={notice} className="flex-row items-center gap-2 p-3">
            <Text className="flex-1 text-sm text-foreground-muted">{notice}</Text>
            {index === 0 && report.accounts.length === 0 ? close : null}
          </View>
        ))}
        {report.accounts.map((account, index) => {
          const driverLabel = providerClients.get(account.driver)?.label ?? account.driver;
          return (
            <AccountLimits
              key={account.id}
              dense
              first={index === 0}
              driver={account.driver}
              accentColor={account.accentColor}
              label={driverLabel}
              instanceLabel={
                account.displayName?.trim() ||
                (account.sourceLabel ? ledgerSourceLabel(account.label) : null) ||
                (account.instanceId && String(account.instanceId) !== String(account.driver)
                  ? account.instanceId
                  : driverLabel)
              }
              detail={account.plan}
              limits={account.limits}
              now={now}
              trailing={index === 0 ? close : undefined}
              footer={
                account.limits.resetCredits && account.resetCreditInput ? (
                  <ResetCredits
                    dense
                    environmentId={environmentId}
                    input={account.resetCreditInput}
                    credits={account.limits.resetCredits}
                    now={now}
                  />
                ) : undefined
              }
            />
          );
        })}
      </ScrollView>
    </View>
  );
}
