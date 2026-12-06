import { connectionStatusTitle } from "@supaterm/client-runtime/connection";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts";

import {
  useClientSettings,
  useClientSettingsHydrated,
  updateClientSettings,
} from "~/hooks/useSettings";
import type { MessageResolver } from "~/i18n/messages";
import type { EnvironmentPresentation } from "~/state/environments";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { EnvironmentRow, EnvironmentRoutesLabel } from "./EnvironmentRow";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { useSearchableSetting } from "./settingsSearch";
import { msg, T, useGT, useMessages } from "gt-react";

const preferences = [
  { value: 100, label: msg("Prefer") },
  { value: 50, label: msg({ context: "load balancing preference" })`Normal` },
  { value: 25, label: msg("Less often") },
  { value: 0, label: msg("Manual only") },
] as const;

const summaryLabels = {
  100: ({ environment }: { environment: string }) => msg`${{ environment }} prefer`,
  25: ({ environment }: { environment: string }) => msg`${{ environment }} less often`,
  0: ({ environment }: { environment: string }) => msg`${{ environment }} manual only`,
} as const;

type LoadPreference = (typeof preferences)[number]["value"];

function loadPreferenceForWeight(weight: number | undefined): LoadPreference {
  if (weight === undefined || weight === 50) return 50;
  if (weight === 0) return 0;
  return weight < 50 ? 25 : 100;
}

function summarizeLoadPreferences(
  environments: ReadonlyArray<Pick<EnvironmentPresentation, "environmentId" | "label">>,
  weights: Readonly<Record<string, number>>,
  resolve: MessageResolver,
): string | null {
  const parts = environments.flatMap((environment) => {
    const preference = loadPreferenceForWeight(weights[environment.environmentId]);
    return preference === 50
      ? []
      : [resolve(summaryLabels[preference]({ environment: environment.label }))];
  });
  return parts.length === 0 ? null : parts.join(" · ");
}

export function LoadBalancingSettings({
  environments,
}: {
  environments: ReadonlyArray<EnvironmentPresentation>;
}) {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const items = preferences.map((entry) => ({ ...entry, label: m(entry.label) }));
  const settings = useClientSettings((current) => ({
    loadBalancingEnabled: current.loadBalancingEnabled,
    loadBalancingWeights: current.loadBalancingWeights,
  }));
  const settingsHydrated = useClientSettingsHydrated();

  if (environments.length < 2) return null;

  const { id, title } = searchableSetting("load-balancing");
  return (
    <FoldedSettingsSection
      id={id}
      title={title}
      summary={
        settings.loadBalancingEnabled
          ? summarizeLoadPreferences(environments, settings.loadBalancingWeights, m)
          : gt({ context: "load balancing is turned off" })`Off`
      }
      control={
        <Switch
          aria-label={gt`Automatically balance load`}
          checked={settings.loadBalancingEnabled}
          disabled={!settingsHydrated}
          onCheckedChange={(loadBalancingEnabled) => updateClientSettings({ loadBalancingEnabled })}
        />
      }
    >
      <p className="px-3 py-2.5 text-xs text-muted-foreground sm:px-4">
        <T>
          New threads in shared projects start on the machine with the most free CPU and memory,
          weighted by each machine's preference.
        </T>
      </p>
      {environments.map((environment) => {
        const skipped = environment.connection.phase !== "connected";
        return (
          <EnvironmentRow
            key={environment.environmentId}
            kind={resolveEnvironmentMachineKind(environment.serverConfig)}
            label={environment.label}
            dimmed={skipped}
            status={
              skipped ? (
                <span className="text-xs text-muted-foreground">
                  {connectionStatusTitle(environment.connection, m)}
                </span>
              ) : null
            }
            subtitle={<EnvironmentRoutesLabel environment={environment} />}
          >
            <Select
              items={items}
              value={loadPreferenceForWeight(
                settings.loadBalancingWeights[environment.environmentId],
              )}
              disabled={!settingsHydrated || !settings.loadBalancingEnabled}
              onValueChange={(value) => {
                if (value === null) return;
                updateClientSettings({
                  loadBalancingWeights: {
                    ...settings.loadBalancingWeights,
                    [environment.environmentId]: value,
                  },
                });
              }}
            >
              <SelectTrigger
                size="xs"
                className="w-32"
                aria-label={gt`${{ environment: environment.label }} load preference`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {items.map(({ value, label }) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </EnvironmentRow>
        );
      })}
    </FoldedSettingsSection>
  );
}
