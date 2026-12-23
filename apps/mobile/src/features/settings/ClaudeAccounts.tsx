import { isProviderCheckPending } from "@supaterm/client-runtime/state/provider-instance-display";
import { managedInstanceLocks } from "@supaterm/client-runtime/managed-policy";
import type { MenuAction } from "@react-native-menu/menu";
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
import { TextInput, View } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { Menu } from "../../components/ui/Menu";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  CLAUDE_DRIVER,
  claudeAccountDraft,
  DEFAULT_CLAUDE_INSTANCE_ID,
  planClaudeAccountSave,
  type ClaudeAccountDraft,
} from "./claude-accounts";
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
  divider,
}: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
  readonly divider: boolean;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const { run, pending, error } = useProviderInstanceMutation(environment);
  const instance = environment.serverConfig.settings.providerInstances[provider.instanceId];
  const { configDir } = claudeAccountDraft(instance);
  const name = provider.displayName ?? "Claude";
  const status = !provider.enabled
    ? gt`Turned off`
    : provider.auth.status === "authenticated"
      ? gt`Signed in`
      : provider.auth.status === "unauthenticated"
        ? gt`Not signed in`
        : isProviderCheckPending(provider)
          ? gt`Checking…`
          : !provider.installed
            ? gt`Not installed`
            : null;
  const removable = provider.instanceId !== DEFAULT_CLAUDE_INSTANCE_ID;
  const actions: MenuAction[] = [
    { id: "edit", title: gt`Edit`, image: "pencil" },
    ...(removable
      ? [
          {
            id: "remove",
            title: gt`Remove`,
            image: "trash",
            attributes: { destructive: true },
          } satisfies MenuAction,
        ]
      : []),
  ];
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
  return (
    <View className={divider ? "border-t border-border-subtle" : undefined}>
      <View className="min-h-16 flex-row items-center gap-3 px-4 py-3">
        <ProviderIcon provider={provider.driver} size={22} />
        <View className="min-w-0 shrink grow gap-0.5">
          <Text textRole="body" className="text-foreground" numberOfLines={1}>
            {name}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted" numberOfLines={2}>
            {[name === "Claude" ? null : "Claude", status, configDir || gt`Default config folder`]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
        {editing ? null : (
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={`${name} options`}
            title={name}
            actions={actions}
            onPressAction={({ nativeEvent }) => {
              if (pending) return;
              if (nativeEvent.event === "edit") setEditing(true);
              else if (nativeEvent.event === "remove") remove();
            }}
          >
            <ControlPill
              icon="ellipsis"
              accessibilityLabel={`${name} options`}
              disabled={pending}
            />
          </Menu>
        )}
      </View>
      {editing ? (
        <ClaudeAccountForm
          environment={environment}
          instanceId={provider.instanceId}
          onDone={() => setEditing(false)}
        />
      ) : error ? (
        <Text accessibilityRole="alert" className="px-4 pb-3 text-danger-foreground">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export function ClaudeAccountEditor({
  environment,
  instanceId,
}: {
  readonly environment: SettingsTarget;
  readonly instanceId: ProviderInstanceId | null;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <ClaudeAccountForm
        environment={environment}
        instanceId={instanceId}
        onDone={() => setEditing(false)}
      />
    );
  }
  return instanceId === null ? (
    <ListActionRow
      icon="plus"
      label={gt`Add ${{ provider: "Claude" }} account`}
      description={gt`Use a ${{ provider: "Claude" }} config folder that is already signed in on this server.`}
      onPress={() => setEditing(true)}
    />
  ) : (
    <ListActionRow
      icon="folder"
      label={gt`Config and plugin folders`}
      onPress={() => setEditing(true)}
    />
  );
}

function ClaudeAccountForm({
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
  const pluginsLabel = gt`Shared plugins folder (optional)`;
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
      <TextInput
        accessibilityLabel={label}
        className="min-h-[48px] rounded-lg border border-border-subtle px-3 py-2 text-base text-foreground"
        placeholderTextColorClassName="accent-foreground-muted"
        placeholder={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!pending && !locks?.configKeys.has(key === "configDir" ? "homePath" : key)}
        value={draft[key]}
        onChangeText={(value) => setDraft((current) => ({ ...current, [key]: value }))}
      />
    );
  }
  return (
    <View className="gap-2 px-4 py-3">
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
      <Text textRole="footnote" className="text-foreground-muted">
        {pluginsLabel}
      </Text>
      {field("pluginCachePath", pluginsLabel, "~/.claude/plugins")}
      {error ? (
        <Text accessibilityRole="alert" className="text-danger-foreground">
          {error}
        </Text>
      ) : null}
      <View className="flex-row justify-end gap-2">
        <ControlPill variant="pill" label={gt`Cancel`} disabled={pending} onPress={onDone} />
        <ControlPill
          variant="primary"
          label={instanceId === null ? gt`Add` : gt`Save`}
          disabled={pending}
          onPress={save}
        />
      </View>
    </View>
  );
}
