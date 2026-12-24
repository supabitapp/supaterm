import * as Equal from "effect/Equal";
import { AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { SourceControlDefinition } from "@supaterm/client-runtime/source-control-clients";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { InlineConfirmButton } from "../InlineConfirm";
import { deriveProviderSettingsFields } from "@supaterm/client-runtime/provider-settings-form";
import { ProviderSettingsForm } from "./ProviderSettingsForm";
import { useManagedPolicy } from "../../state/managedPolicy";
import { managedByMessage, managedSettingDenial } from "@supaterm/client-runtime/managed-policy";
import { useEnvironmentScope } from "../../state/session";
import { T, useGT, useMessages } from "gt-react";

export function SourceControlHostSettings({
  environmentId,
  definition,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly definition: SourceControlDefinition & {
    readonly settings: NonNullable<SourceControlDefinition["settings"]>;
  };
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const saved = useEnvironmentSettings(
    environmentId,
    (settings) => settings.sourceControlHosts[definition.kind],
  );
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: `save ${definition.label} settings`,
  });
  const [saving, setSaving] = useState(false);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const formDefinition = { settingsSchema: definition.settings };
  const hasSaved = Object.values(saved ?? {}).some((value) => value !== "");
  const messages = useMessages();
  const policy = useManagedPolicy(environmentId);
  const lockedKeys = new Set(
    deriveProviderSettingsFields(formDefinition, saved ?? {})
      .map((field) => field.key)
      .filter(
        (key) =>
          managedSettingDenial([policy], [`sourceControlHosts.${definition.kind}.${key}`]) !==
          undefined,
      ),
  );
  const managed =
    policy !== undefined && lockedKeys.size > 0
      ? { keys: lockedKeys, reason: managedByMessage(policy.organization, messages) }
      : undefined;

  const save = async (fields: Record<string, unknown>) => {
    setSaving(true);
    const result = await updateSettings({
      environmentId,
      input: { patch: { sourceControlHosts: { [definition.kind]: fields } } },
    });
    setSaving(false);
    if (result._tag === "Success") onSaved();
  };

  return (
    // Locked while saving, so an edit made mid-request is not overwritten by the saved value.
    <fieldset disabled={saving || !canWriteSettings} className="contents">
      {!canWriteSettings ? (
        <p className="text-xs text-muted-foreground">
          <T>This connection cannot change host settings.</T>
        </p>
      ) : null}
      <ProviderSettingsForm
        definition={formDefinition}
        value={saved ?? {}}
        idPrefix={`source-control-${definition.kind}-${environmentId}`}
        environmentId={environmentId}
        managed={managed}
        onChange={(next) => {
          const fields = next ?? {};
          const changed = Object.fromEntries(
            Object.entries(fields).filter(([key, value]) => !Equal.equals(saved?.[key], value)),
          );
          const cleared = Object.keys(saved ?? {}).filter((key) => !(key in fields));
          void save({ ...changed, ...Object.fromEntries(cleared.map((key) => [key, ""])) });
        }}
      />
      {hasSaved ? (
        <div className="flex justify-end pt-2">
          <InlineConfirmButton
            size="xs"
            variant="outline"
            disabled={saving || managed !== undefined}
            label={gt`Remove`}
            confirmLabel={gt`Confirm remove`}
            tooltip={gt`Remove the saved ${{ host: definition.label }} settings`}
            confirmTooltip={gt`Click again to remove the saved ${{ host: definition.label }} settings and credentials.`}
            onConfirm={() =>
              void save(Object.fromEntries(Object.keys(saved ?? {}).map((key) => [key, ""])))
            }
          />
        </div>
      ) : null}
    </fieldset>
  );
}
