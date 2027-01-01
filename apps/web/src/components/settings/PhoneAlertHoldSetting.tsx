import {
  environmentWriteFailure,
  writeToEnvironments,
} from "@supaterm/client-runtime/environment-matrix";
import {
  PHONE_ALERT_HOLD_DESCRIPTION,
  phoneAlertHoldTargets,
} from "@supaterm/client-runtime/phone-alert-hold";
import { scopedSwitch } from "@supaterm/client-runtime/scoped-switch";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import { useMessages } from "gt-react";
import { useState } from "react";

import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** One switch for every environment that sends phone alerts. */
export function PhoneAlertHoldSetting() {
  const m = useMessages();
  const row = useSearchableSetting()("phone-alert-hold");
  const { environments } = useEnvironments();
  const writable = useEnvironmentsWithScope(environments, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [saving, setSaving] = useState<boolean | null>(null);
  const targets = phoneAlertHoldTargets(environments, (id) => writable.has(id));
  if (targets.length === 0) return null;
  const state = scopedSwitch(targets, m);
  const save = async (on: boolean) => {
    setSaving(on);
    const outcome = await writeToEnvironments(state.writes(on), ({ environmentId }) =>
      updateSettings({ environmentId, input: { patch: { holdPhoneAlertsAtComputer: on } } }),
    );
    setSaving(null);
    const failure = environmentWriteFailure(outcome, m);
    if (failure !== null) {
      toastManager.add({ type: "error", title: failure.title, description: failure.message });
    }
  };
  return (
    <SettingsRow
      {...row}
      description={m(PHONE_ALERT_HOLD_DESCRIPTION)}
      status={state.note}
      control={
        <Switch
          checked={saving ?? state.value}
          mixed={saving === null && state.mixed}
          disabled={state.disabled || saving !== null}
          onCheckedChange={(on) => void save(on)}
          aria-label={row.title}
        />
      }
    />
  );
}
