import type { ServerProvider } from "@supaterm/contracts/server";
import {
  providerUsageAccessEnabled,
  usageAccessReadsSentence,
} from "@supaterm/client-runtime/state/usage-access";
import {
  type ProviderInstanceConfig,
  withProviderUsageAccess,
} from "@supaterm/contracts/providerInstance";
import { useGT, useMessages } from "gt-react-native";

import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

/** Whether Supaterm may read an agent's usage, and what it reads. */
export function ProviderUsageAccess(props: {
  readonly instance: ProviderInstanceConfig;
  readonly provider: ServerProvider | null | undefined;
  readonly disabled: boolean;
  readonly onApply: (next: ProviderInstanceConfig) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { instance } = props;
  const reads = usageAccessReadsSentence(instance.driver, m);
  if (reads === null) return null;
  return (
    <SettingsSection footer={reads}>
      <SettingsSwitchRow
        label={gt`Show in Usage`}
        value={providerUsageAccessEnabled(instance, props.provider)}
        disabled={props.disabled}
        onValueChange={(allowed) =>
          props.onApply(
            withProviderUsageAccess(instance, instance.driver, allowed ? "allowed" : "denied"),
          )
        }
      />
    </SettingsSection>
  );
}
