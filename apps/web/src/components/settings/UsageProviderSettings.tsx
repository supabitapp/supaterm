import { textDirection } from "../../textDirection";
import {
  type UsageSourceKind,
  usageSourceKindLabel,
  usageSourceName,
} from "@supaterm/client-runtime/usage-sources";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { UnifiedSettings } from "@supaterm/contracts/settings";
import { UsageLimitSourceId } from "@supaterm/contracts/usageLimitSourceId";
import { T, useGT, useMessages, Var } from "gt-react";
import { LinkIcon, NetworkIcon, PlusIcon } from "@supaterm/icons";
import { useState } from "react";

import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useServerConfigs } from "../../state/entities";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { UsageLimitSourceDialog, type UsageSourceTarget } from "./AddUsageLimitSourceDialog";
import {
  RemoveSettingsItemDialog,
  SettingsItemRow,
  useSaveEnvironmentSettings,
} from "./SettingsItemRow";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsEmptyRow, SettingsRow, SettingsSection } from "./settingsLayout";
function RemoveUsageProviderButton({
  label,
  onConfirm,
}: {
  readonly label: string;
  readonly onConfirm: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="xs" variant="ghost" onClick={() => setOpen(true)}>
        <T>Remove</T>
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Remove <Var>{label}</Var>?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>The saved connection and its credentials are removed from this environment.</T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
            >
              <T>Remove</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

const KIND_ICONS = { cliproxy: NetworkIcon, http: LinkIcon };

/** Rows that list, add, edit, and remove the places one environment reads usage limits from. */
export function UsageProviderSettings({
  environmentId,
  environmentLabel,
  sources,
  readOnly,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly sources: UnifiedSettings["usageLimitSources"];
  readonly readOnly: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const saveSettings = useSaveEnvironmentSettings(environmentId);
  const readings = useServerConfigs().get(environmentId)?.usageLimitSources;
  const [editing, setEditing] = useState<UsageSourceTarget | null>(null);
  const [removing, setRemoving] = useState<{
    readonly id: UsageLimitSourceId;
    readonly name: string;
  } | null>(null);
  const kinds: ReadonlyArray<{ readonly kind: UsageSourceKind; readonly description: string }> = [
    { kind: "cliproxy", description: gt`Limits of every account a hub pools` },
    { kind: "http", description: gt`Limits your own endpoint reports as JSON` },
  ];

  return (
    <>
      <SettingsSection
        {...searchableSetting("usage-providers")}
        description={gt`Other places to read subscription limits from. They show in Usage → Limits.`}
        headerAction={
          !readOnly ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setAdding("cliproxy")}>
                <PlusIcon aria-hidden />
                <T>Add hub</T>
              </Button>
              <Button size="sm" variant="outline" onClick={() => setAdding("http")}>
                <PlusIcon aria-hidden />
                <T>Add HTTP source</T>
              </Button>
            </div>
          ) : null
        }
      >
        {entries.length === 0 ? (
          <SettingsEmptyRow
            title={gt`No usage sources`}
            description={
              readOnly
                ? gt`Hubs and HTTP endpoints show account quotas next to your providers.`
                : gt`Add a hub or an HTTP endpoint to see account quotas next to your providers.`
            }
          />
        ) : (
          entries.map(([id, source]) => {
            const kindLabel = usageSourceKindLabel(source.kind, m);
            const label = source.label?.trim() || source.url;
            return (
              <SettingsRow
                key={id}
                title={
                  <span dir={label === source.url ? undefined : textDirection(label)}>{label}</span>
                }
                description={
                  <span className="break-all">
                    {source.enabled ? kindLabel : gt`${{ name: kindLabel }} · Disabled`}
                    {label !== source.url ? ` · ${source.url}` : ""}
                  </span>
                }
                control={
                  !readOnly ? (
                    <RemoveUsageProviderButton
                      label={label}
                      onConfirm={() => updateSettings({ usageLimitSources: { [id]: null } })}
                    />
                  ) : null
                }
              />
            );
          })
        )}
      </SettingsSection>
      {editing !== null && !readOnly ? (
        <UsageLimitSourceDialog
          target={editing}
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          sources={sources}
          // A save that finishes after another dialog opened leaves that one open.
          onClose={() => setEditing((current) => (current === editing ? null : current))}
        />
      ) : null}
      {removing !== null && !readOnly ? (
        <RemoveSettingsItemDialog
          name={removing.name}
          description={
            <T>
              Its limits no longer show in Usage. Any key stored on <Var>{environmentLabel}</Var> is
              deleted.
            </T>
          }
          onRemove={() => saveSettings({ usageLimitSources: { [removing.id]: null } })}
          onClose={() => setRemoving((current) => (current === removing ? null : current))}
        />
      ) : null}
    </>
  );
}
