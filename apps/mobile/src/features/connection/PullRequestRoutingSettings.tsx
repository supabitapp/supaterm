import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import * as Dialog from "../../components/ui/Dialog";
import { useAtomValue } from "@effect/atom-react";
import {
  connectionAddressLabel,
  connectionCatalogDisplayUrl,
  connectionRouteKind,
  pullRequestRoutingConnectionKey,
  pullRequestRoutingPermissionFor,
  type PullRequestRoutingPermission,
} from "@supaterm/client-runtime/connection";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";

import { environmentActionLabelsAtom, relayLabelsAtom } from "../../state/presentation";
import { environmentCatalog } from "../../connection/catalog";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { DisclosureChevron } from "../../components/ui/DisclosureChevron";
import { MotionPresence } from "../../components/ui/MotionPresence";
import { showcaseEnvironmentDisplayUrl } from "../showcase/showcaseEnvironmentRows";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";

const SHOWCASE_ENABLED = process.env.EXPO_PUBLIC_SHOWCASE === "1";

const options: ReadonlyArray<{
  value: PullRequestRoutingPermission;
  label: string | Msg;
  description: string;
}> = [
  {
    value: "off",
    label: msg({ context: "pull request routing permission" })`Off`,
    description: msg("Keep source control requests on this environment."),
  },
  {
    value: "read",
    label: msg("Read PRs"),
    description: msg("Share PR data with other enabled environments."),
  },
  {
    value: "read-write",
    label: msg("Read and act"),
    description: msg(
      "Actions may use broader source control permissions than the original environment.",
    ),
  },
];

export function PullRequestRoutingSettings() {
  const gt = useGT();
  const m = useMessages();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const permissions = useAtomValue(environmentCatalog.pullRequestRoutingPermissionsValueAtom);
  const update = useAtomCommand(environmentCatalog.setPullRequestRoutingPermission);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const relayLabels = useAtomValue(relayLabelsAtom);
  const actionLabels = useAtomValue(environmentActionLabelsAtom);
  if (catalog.entries.size === 0) return null;

  return (
    <View className="mt-5">
      <SettingsSection
        title={gt`Pull request routing`}
        footer={gt`Choose environments you trust to share PR data and use each other's source control access. Enable both environments. This applies only to this client.`}
      >
        {[...catalog.entries.values()].map((entry, index) => {
          const environmentId = entry.target.environmentId;
          const selected = pullRequestRoutingPermissionFor(entry, permissions);
          const selectedLabel = m(options.find((option) => option.value === selected)?.label ?? "");
          const disabled =
            !catalog.isReady || saving || pullRequestRoutingConnectionKey(entry) === null;
          const displayUrl =
            (SHOWCASE_ENABLED ? showcaseEnvironmentDisplayUrl(entry.target.label) : undefined) ??
            connectionCatalogDisplayUrl(entry);
          return (
            <View key={environmentId}>
              {index > 0 ? <ListRowSeparator /> : null}
              <RowPressable
                accessibilityRole="button"
                accessibilityLabel={gt`${{ environment: actionLabels.get(environmentId) ?? entry.target.label }} pull request routing`}
                accessibilityState={{ expanded: expanded === environmentId }}
                accessibilityValue={{ text: selectedLabel }}
                className="active:bg-subtle"
                onPress={() => setExpanded(expanded === environmentId ? null : environmentId)}
              >
                <ListRowLayout
                  label={
                    <Text className="font-supaterm-bold">
                      {relayLabels.get(environmentId) ?? entry.target.label}
                    </Text>
                  }
                  description={
                    connectionRouteKind(entry) !== "relay" && displayUrl
                      ? connectionAddressLabel(displayUrl, m)
                      : undefined
                  }
                  detail={selectedLabel}
                  accessory={
                    <DisclosureChevron
                      expanded={expanded === environmentId}
                      size={14}
                      tintColorClassName="accent-icon-muted"
                    />
                  }
                />
              </RowPressable>
              <MotionPresence visible={expanded === environmentId}>
                {options.map((option) => (
                  <ListChoiceRow
                    key={option.value}
                    label={m(option.label)}
                    description={m(option.description)}
                    separated
                    selected={selected === option.value}
                    disabled={disabled}
                    onPress={() => {
                      setSaving(true);
                      void update({ environmentId, permission: option.value }).then((result) => {
                        setSaving(false);
                        if (result._tag === "Failure")
                          Dialog.alert(
                            gt`Could not save pull request routing permission`,
                            gt`Try again before leaving this screen.`,
                          );
                      });
                    }}
                  />
                ))}
              </MotionPresence>
            </View>
          );
        })}
      </SettingsSection>
    </View>
  );
}
