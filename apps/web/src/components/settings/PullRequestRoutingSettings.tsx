import { useAtomValue } from "@effect/atom-react";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts";
import {
  pullRequestRoutingConnectionKey,
  pullRequestRoutingPermissionFor,
  type PullRequestRoutingPermission,
} from "@supaterm/client-runtime/connection";
import { useState } from "react";

import { environmentCatalog } from "~/connection/catalog";
import type { EnvironmentPresentation } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { distinguishingAddress, EnvironmentRow, thisMachineLabel } from "./EnvironmentRow";
import { FoldedSettingsSection } from "./FoldedSettingsSection";
import { useSearchableSetting } from "./settingsSearch";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import type { MessageResolver } from "~/i18n/messages";

const options: ReadonlyArray<{ value: PullRequestRoutingPermission; label: string | Msg }> = [
  { value: "off", label: msg({ context: "pull request routing permission" })`Off` },
  { value: "read", label: msg("Read PRs") },
  { value: "read-write", label: msg("Read and act") },
];

const SUMMARY_LABELS = {
  "read-write": ({ environments }: { environments: string }) =>
    msg`${{ environments }} read and act`,
  read: ({ environments }: { environments: string }) => msg`${{ environments }} read PRs`,
} as const;

function summarizePullRequestRouting(
  entries: ReadonlyArray<{
    readonly label: string;
    readonly permission: PullRequestRoutingPermission;
  }>,
  resolve: MessageResolver,
): string | null {
  const groups = (["read-write", "read"] as const).flatMap((permission) => {
    const labels = entries.filter((entry) => entry.permission === permission);
    return labels.length === 0
      ? []
      : [
          resolve(
            SUMMARY_LABELS[permission]({
              environments: labels.map((entry) => entry.label).join(", "),
            }),
          ),
        ];
  });
  return groups.length === 0 ? null : groups.join(" · ");
}

export function PullRequestRoutingSettings({
  environments,
}: {
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
}) {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const items = options.map((option) => ({ ...option, label: m(option.label) }));
  const permissions = useAtomValue(environmentCatalog.pullRequestRoutingPermissionsValueAtom);
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const update = useAtomCommand(environmentCatalog.setPullRequestRoutingPermission);
  const [saving, setSaving] = useState(false);

  if (environments.length < 2) return null;

  const { id, title } = searchableSetting("pull-request-routing");
  return (
    <FoldedSettingsSection
      id={id}
      title={title}
      summary={
        summarizePullRequestRouting(
          environments.map((environment) => ({
            label: environment.label,
            permission: pullRequestRoutingPermissionFor(environment.entry, permissions),
          })),
          m,
        ) ?? gt({ context: "pull request routing permission" })`Off`
      }
      expandedDescription={
        <T>
          Machines you trust here can read PR data through each other's source control access.
          Enable both machines. Read and act may use broader permissions than the machine that owns
          them. This applies only to this device.
        </T>
      }
    >
      {environments.map((environment) => (
        <EnvironmentRow
          key={environment.environmentId}
          stackOnNarrow
          className="gap-x-2 py-1 max-sm:pt-3"
          kind={resolveEnvironmentMachineKind(environment.serverConfig)}
          label={environment.label}
          status={thisMachineLabel(environment, m)}
          subtitle={distinguishingAddress(environment, environments, m)}
        >
          <Select
            items={items}
            value={pullRequestRoutingPermissionFor(environment.entry, permissions)}
            disabled={
              !catalog.isReady ||
              saving ||
              pullRequestRoutingConnectionKey(environment.entry) === null
            }
            onValueChange={(permission) => {
              if (permission === null) return;
              setSaving(true);
              void update({ environmentId: environment.environmentId, permission }).then(
                (result) => {
                  setSaving(false);
                  if (result._tag === "Failure")
                    toastManager.add({
                      type: "error",
                      title: gt`Could not save pull request routing permission`,
                    });
                },
              );
            }}
          >
            <SelectTrigger
              variant="ghost"
              size="comfortable"
              className="-me-2 w-44 @max-sm/env-row:ms-3 @max-sm/env-row:flex-1"
              aria-label={gt`${{ environment: environment.label }} pull request routing`}
            >
              <SelectValue className="ms-auto flex-initial @max-sm/env-row:ms-0" />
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
      ))}
    </FoldedSettingsSection>
  );
}
