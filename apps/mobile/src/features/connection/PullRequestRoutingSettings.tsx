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
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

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
  const entries = [...catalog.entries.values()];
  if (entries.length === 0) return null;

  return (
    <View className="mt-5 gap-3">
      <SettingsSection title={gt`Pull request routing`}>
        {entries.map((entry) => {
          const environmentId = entry.target.environmentId;
          const selected = pullRequestRoutingPermissionFor(entry, permissions);
          const disabled =
            !catalog.isReady || saving || pullRequestRoutingConnectionKey(entry) === null;
          const showAddress =
            connectionRouteKind(entry) !== "relay" ||
            entries.some(
              (other) =>
                other !== entry &&
                other.target.label === entry.target.label &&
                connectionRouteKind(other) === "relay",
            );
          const displayUrl =
            (SHOWCASE_ENABLED ? showcaseEnvironmentDisplayUrl(entry.target.label) : undefined) ??
            connectionCatalogDisplayUrl(entry);
          return (
            <View key={environmentId}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`${{ environment: entry.target.label }} pull request routing`}
                accessibilityState={{ expanded: expanded === environmentId }}
                className="flex-row items-center gap-3 p-4"
                onPress={() => setExpanded(expanded === environmentId ? null : environmentId)}
              >
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text className="text-base font-supaterm-bold text-foreground">
                    {entry.target.label}
                  </Text>
                  {showAddress && displayUrl ? (
                    <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                      {connectionAddressLabel(displayUrl, m)}
                    </Text>
                  ) : null}
                </View>
                <Text className="text-sm text-foreground-muted">
                  {m(options.find((option) => option.value === selected)?.label ?? "")}
                </Text>
                <DisclosureChevron
                  expanded={expanded === environmentId}
                  size={12}
                  tintColorClassName="accent-icon-muted"
                />
              </Pressable>
              <MotionPresence visible={expanded === environmentId}>
                {options.map((option) => (
                  <ListChoiceRow
                    key={option.value}
                    label={m(option.label)}
                    description={m(option.description)}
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
      <Text className="px-2 text-sm text-foreground-muted">
        {gt`Choose environments you trust to share PR data and use each other's source control access. Enable both environments. This applies only to this client.`}
      </Text>
    </View>
  );
}
