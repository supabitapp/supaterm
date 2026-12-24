import { isProviderCheckPending } from "@supaterm/client-runtime/state/provider-instance-display";
import { managedInstanceLocks } from "@supaterm/client-runtime/managed-policy";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  type ProviderInstanceId,
  type ProviderInstanceMutation,
  type ServerProvider,
} from "@supaterm/contracts";
import { useRef, useState } from "react";
import { View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { RowActions, type RowActionItem } from "../../components/ui/RowActions";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  CLAUDE_DRIVER,
  claudeAccountDraft,
  DEFAULT_CLAUDE_INSTANCE_ID,
  planClaudeAccountSave,
  type ClaudeAccountDraft,
} from "./claude-accounts";
import { SettingsSection } from "./components/SettingsSection";
import type { SettingsTarget } from "./settings-environment-filter";
import { useGT, useMessages } from "gt-react-native";

function useProviderInstanceMutation(environment: SettingsTarget) {
  const mutate = useAtomCommand(serverEnvironment.mutateProviderInstance, {
    reportFailure: false,
    reportDefect: false,
  });
  const gt = useGT();
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(providerInstanceMutation: ProviderInstanceMutation) {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    const result = await mutate({
      environmentId: environment.environmentId,
      input: { patch: {}, providerInstanceMutation },
    });
    pendingRef.current = false;
    setPending(false);
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error
          ? failure.message
          : gt`Could not save the ${{ provider: "Claude" }} account.`,
      );
    }
    return false;
  }
  return { run, pending, error, setError };
}

export function ClaudeAccount({
  environment,
  provider,
}: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const { run, pending, error } = useProviderInstanceMutation(environment);
  const instance = environment.serverConfig.settings.providerInstances[provider.instanceId];
  const { configDir } = claudeAccountDraft(instance);
  const name = provider.displayName ?? "Claude";
  const status = !provider.enabled
    ? null
    : provider.auth.status === "authenticated"
      ? gt`Signed in`
      : provider.auth.status === "unauthenticated"
        ? gt`Not signed in`
        : isProviderCheckPending(provider)
          ? gt`Checking…`
          : !provider.installed
            ? gt`Not installed`
            : null;
  function remove() {
    Dialog.alert(
      gt`Remove ${{ account: name }}?`,
      gt`It leaves the model picker on ${{ environment: environment.label }}. The config folder and its sign-in stay on the server.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: gt`Remove`,
          style: "destructive",
          onPress: () => {
            void run({ operation: "remove", instanceId: provider.instanceId });
          },
        },
      ],
    );
  }
  const actions: RowActionItem[] = [
    { id: "edit", label: gt`Edit`, disabled: pending, onPress: () => setEditing(true) },
  ];
  if (provider.instanceId !== DEFAULT_CLAUDE_INSTANCE_ID) {
    actions.push({
      id: "remove",
      label: gt`Remove`,
      destructive: true,
      disabled: pending,
      onPress: remove,
    });
  }
  return (
    <>
      <ListRowLayout
        leading={<ProviderIcon provider={provider.driver} size={22} />}
        label={name}
        labelLines={1}
        disabled={!provider.enabled}
        detail={provider.enabled ? undefined : gt({ context: "provider status" })`Disabled`}
        description={[
          name === "Claude" ? null : "Claude",
          status,
          configDir || gt`Default config folder`,
        ]
          .filter(Boolean)
          .join(" · ")}
        descriptionLines={2}
        accessory={editing ? null : <RowActions name={name} actions={actions} menuOnly />}
      />
      {editing ? (
        <View className="pt-2 pr-4 pb-3 pl-13">
          <ClaudeAccountForm
            environment={environment}
            instanceId={provider.instanceId}
            onDone={() => setEditing(false)}
          />
        </View>
      ) : error ? (
        <Text
          accessibilityRole="alert"
          textRole="footnote"
          className="pr-4 pb-3 pl-13 text-danger-foreground"
        >
          {error}
        </Text>
      ) : null}
    </>
  );
}

export function AddClaudeAccount({ environment }: { readonly environment: SettingsTarget }) {
  const gt = useGT();
  const [adding, setAdding] = useState(false);
  const description = gt`Use a ${{ provider: "Claude" }} config folder that is already signed in on this server.`;
  if (adding) {
    return (
      <SettingsSection>
        <View className="px-4 py-3">
          <ClaudeAccountForm
            environment={environment}
            instanceId={null}
            onDone={() => setAdding(false)}
          />
        </View>
      </SettingsSection>
    );
  }
  return (
    <SettingsSection footer={description}>
      <ListActionRow
        icon="plus"
        label={gt`Add ${{ provider: "Claude" }} account`}
        accessibilityHint={description}
        onPress={() => setAdding(true)}
      />
    </SettingsSection>
  );
}

export function ClaudeAccountForm({
  environment,
  instanceId,
  onDone,
}: {
  readonly environment: SettingsTarget;
  readonly instanceId: ProviderInstanceId | null;
  readonly onDone: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const locks = managedInstanceLocks(environment.serverConfig.managedPolicy, CLAUDE_DRIVER, m);
  const [draft, setDraft] = useState(() =>
    claudeAccountDraft(
      instanceId === null
        ? undefined
        : environment.serverConfig.settings.providerInstances[instanceId],
    ),
  );
  const { run, pending, error, setError } = useProviderInstanceMutation(environment);
  function save() {
    const plan = planClaudeAccountSave(
      {
        providerInstances: environment.serverConfig.settings.providerInstances,
        instanceId,
        draft,
      },
      m,
    );
    if ("error" in plan) {
      setError(plan.error);
      return;
    }
    void run(plan.mutation).then((saved) => {
      if (saved) onDone();
    });
  }
  function field(key: keyof ClaudeAccountDraft, label: string, placeholder: string) {
    return (
      <View className="gap-1.5">
        <Text
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          textRole="footnote"
          className="text-foreground-muted"
        >
          {label}
        </Text>
        <AppTextInput
          accessibilityLabel={label}
          placeholder={placeholder}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!pending && !locks?.configKeys.has(key === "configDir" ? "homePath" : key)}
          value={draft[key]}
          onChangeText={(value) => setDraft((current) => ({ ...current, [key]: value }))}
        />
      </View>
    );
  }
  return (
    <View className="gap-3">
      {instanceId === null ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Point at a ${{ variable: "CLAUDE_CONFIG_DIR" }} folder on ${{ environment: environment.label }} where ${{ product: "Claude Code" }} is already signed in. Sign in there with the ${{ cli: "Claude CLI" }} first.`}
        </Text>
      ) : null}
      {field("name", gt`Account name`, gt`Name, e.g. Work`)}
      {field(
        "configDir",
        gt`${{ provider: "Claude" }} config folder`,
        gt`Config folder, e.g. ${{ path: "~/.claude-work" }}`,
      )}
      {field("pluginCachePath", gt`Shared plugins folder (optional)`, "~/.claude/plugins")}
      {error ? (
        <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
          {error}
        </Text>
      ) : null}
      <View className="flex-row justify-end gap-2">
        <Button size="compact" tone="text" label={gt`Cancel`} disabled={pending} onPress={onDone} />
        <Button
          size="compact"
          tone="primary"
          label={instanceId === null ? gt`Add` : gt`Save`}
          disabled={pending}
          onPress={save}
        />
      </View>
    </View>
  );
}
