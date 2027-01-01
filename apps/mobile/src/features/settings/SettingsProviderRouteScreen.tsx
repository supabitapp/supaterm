import { chatGptSwitchBack, codexCliSwitch } from "@supaterm/client-runtime/codex-cli-switch";
import {
  CODEX_CLI_SWITCH,
  CHATGPT_SWITCH_BACK,
  codexCliSwitchPrompt,
  chatGptSwitchBackPrompt,
} from "@supaterm/client-runtime/codex-cli-switch-copy";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, usePreventRemove, type StaticScreenProps } from "@react-navigation/native";
import {
  canManageProviderAccount,
  classifyProviderEnvironmentAccess,
  describeProviderInstance,
  isProviderSwitchFixed,
  providerEnvironmentUnavailableText,
  providerInstanceRemovalKind,
  providerInstanceRemovalPrompt,
  readCodexSetupMode,
  resolveRemoteOperateAccess,
  selectedProjectIds,
  withProviderAccentColor,
  withProviderEnabled,
} from "@supaterm/client-runtime/provider-instance-settings";
import {
  applyProviderDraft,
  clearedProviderDraft,
  EMPTY_PROVIDER_DRAFT,
  hasProviderDraft,
  type ProviderInstanceDraft,
  providerDraftProblems,
  type ProviderTextId,
  savedProviderText,
  withProviderDraftArguments,
  withProviderDraftText,
} from "@supaterm/client-runtime/provider-instance-draft";
import {
  getProviderRestartNotice,
  isProviderUpdateActive,
} from "@supaterm/client-runtime/provider-update";
import { providerPageStatus } from "@supaterm/client-runtime/provider-page-text";
import { normalizeProviderAccentColor } from "@supaterm/client-runtime/state/provider-instance-display";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ProviderInstanceId } from "@supaterm/contracts/providerInstance";
import { providerSecretSettings } from "@supaterm/client-runtime/provider-secret-forms";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, type RefObject, useRef, useState } from "react";
import { Keyboard, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import type { AppBarConfirm } from "../../components/ui/AppBar.types";
import { ColorRow } from "../../components/ui/ColorRow";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useEnvironments } from "../../state/environments";
import { environmentSession } from "../../state/session";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";
import { useReasonAlert } from "./components/ProblemRow";
import { ProviderStatusDot } from "./components/ProviderStatusDot";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsNote } from "./components/SettingsNote";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  ProviderConfigSections,
  ProviderEnvironmentSection,
  providerSignInKeyRow,
} from "./ProviderFields";
import { ProviderModelsRow } from "./ProviderModelsRow";
import { ProviderSecretSheet, ProviderVariableSheet } from "./ProviderSecretSheets";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";
import { leaveSettingsPage, pushSettingsPage } from "./settings-navigation";
import { ProviderAccount } from "./ProviderAccount";
import { ProviderProgramSection, ProviderVersionSection } from "./ProviderProgram";
import { ProviderUsageAccess } from "./ProviderUsageAccess";
import { useProviderInstanceEditor } from "./useProviderInstanceEditor";

export function SettingsProviderRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
}>) {
  const { environmentId, instanceId } = route.params;
  const gt = useGT();
  const m = useMessages();
  const { environments } = useEnvironments();
  const environment = environments.find((entry) => entry.environmentId === environmentId);
  const session = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const navigation = useNavigation();
  // Held here so a dropped connection, which replaces the page below, keeps what was typed.
  const [draft, setDraft] = useState(EMPTY_PROVIDER_DRAFT);
  const guarded = hasProviderDraft(draft);
  const leavingRef = useRef(false);
  usePreventRemove(guarded, ({ data }) => {
    if (leavingRef.current) {
      navigation.dispatch(data.action);
      return;
    }
    Dialog.alert(
      gt`Discard changes?`,
      gt`Your unsaved changes will be lost.`,
      [
        { text: gt`Keep editing`, style: "cancel" },
        {
          text: gt`Discard changes`,
          style: "destructive",
          onPress: () => navigation.dispatch(data.action),
        },
      ],
      { cancelable: true },
    );
  });
  if (!environment) {
    return (
      <ProviderPage title={gt`Provider`} guarded={guarded}>
        <Notice
          title={gt`Device unavailable`}
          description={gt`This environment is no longer saved on this device.`}
        />
      </ProviderPage>
    );
  }
  const access = classifyProviderEnvironmentAccess({
    connectionPhase: environment.connection.phase,
    hasServerConfig: environment.serverConfig !== null,
    operateAccess: resolveRemoteOperateAccess({
      session: AsyncResult.getOrElse(session, () => null),
      isPending: session.waiting,
      hasError: session._tag === "Failure",
    }),
  });
  if (
    (access.kind !== "editable" && access.kind !== "read-only") ||
    environment.serverConfig === null
  ) {
    const { title, description, error } = providerEnvironmentUnavailableText(
      access.kind === "editable" || access.kind === "read-only"
        ? { kind: "loading", reason: "config" }
        : access,
      environment,
      m,
    );
    return (
      <ProviderPage title={gt`Provider`} guarded={guarded}>
        <Notice title={title} description={description} error={error} />
      </ProviderPage>
    );
  }
  return (
    <ProviderDetail
      key={`${environmentId}:${instanceId}`}
      environment={{ ...environment, serverConfig: environment.serverConfig }}
      instanceId={instanceId}
      readOnly={access.kind === "read-only"}
      draft={draft}
      setDraft={setDraft}
      leavingRef={leavingRef}
    />
  );
}

function ProviderPage({
  title,
  guarded,
  confirm,
  scroll,
  children,
}: {
  readonly title: string;
  readonly guarded: boolean;
  readonly confirm?: AppBarConfirm | undefined;
  readonly scroll?: RefObject<ScrollViewInstance | null>;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    // Native Back pops before removal guards; a bar action lets the guard run first.
    <SettingsScreen title={title} guardBack={guarded} confirm={confirm}>
      <ScreenScrollView
        ref={scroll}
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {children}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function Notice(props: {
  readonly title: string;
  readonly description: string;
  readonly error?: string | null;
}) {
  return (
    <SettingsSection>
      <ListRowLayout
        label={props.title}
        description={props.description}
        meta={
          props.error ? (
            <Text selectable textRole="footnote" className="text-foreground-muted">
              {props.error}
            </Text>
          ) : undefined
        }
      />
    </SettingsSection>
  );
}

function ProviderDetail(props: {
  readonly environment: SettingsTarget;
  readonly instanceId: ProviderInstanceId;
  readonly readOnly: boolean;
  readonly draft: ProviderInstanceDraft;
  readonly setDraft: (update: (draft: ProviderInstanceDraft) => ProviderInstanceDraft) => void;
  readonly leavingRef: RefObject<boolean>;
}) {
  const { environment, instanceId, readOnly, draft, setDraft, leavingRef } = props;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const project = projectGroups.find((group) => group.key === selectedProjectKey);
  const projectIds = selectedProjectIds(
    projectGroups,
    selectedProjectKey,
    environment.environmentId,
  );
  const {
    row,
    providers,
    pending,
    save,
    saveNow,
    remove,
    canSetProjectEnabled,
    setProjectEnabled,
  } = useProviderInstanceEditor(environment, instanceId, projectIds);
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sheet, setSheet] = useState<
    | { readonly kind: "secret"; readonly id: string }
    | { readonly kind: "variable"; readonly name: string | null }
    | null
  >(null);
  const showReason = useReasonAlert();
  const scroll = useRef<ScrollViewInstance | null>(null);
  const sectionTops = useRef(new Map<ProviderTextId, number>());
  const barOverlap = useBarOverlap();
  if (!row) {
    return (
      <ProviderPage title={gt`Provider`} guarded={hasProviderDraft(draft)}>
        <SettingsNote>{gt`This provider is no longer available on this device.`}</SettingsNote>
      </ProviderPage>
    );
  }
  const description = describeProviderInstance(
    { config: environment.serverConfig, providers, row, projectIds },
    m,
  );
  const { instance, name, provider } = description;
  const { projectScoped, projectDenial } = description.enablement;
  // Everything but the switch belongs to the environment, so a selected project locks it.
  const locked = readOnly || projectScoped;
  const disabled = locked || pending;
  const textLocked = locked || saving;
  const problems = attempted
    ? providerDraftProblems(draft, description)
    : new Set<ProviderTextId>();
  const changed = hasProviderDraft(draft);
  const changeText = (id: ProviderTextId, text: string) =>
    setDraft((current) => withProviderDraftText(current, instance, id, text));
  const pickColor = (color: string | undefined) =>
    saveNow(withProviderAccentColor(instance, color ?? ""));
  const saveDraft = async () => {
    Keyboard.dismiss();
    if (disabled) return;
    const [first] = providerDraftProblems(draft, description);
    setAttempted(first !== undefined);
    if (first !== undefined) {
      const top = sectionTops.current.get(first) ?? 0;
      scroll.current?.scrollTo({ y: Math.max(0, top - 16) - barOverlap });
      return;
    }
    setSaving(true);
    const saved = await saveNow(applyProviderDraft(draft, description));
    setSaving(false);
    if (saved) setDraft(clearedProviderDraft);
  };
  const placeSection = (id: ProviderTextId, top: number) => {
    sectionTops.current.set(id, top);
  };
  const secret =
    sheet?.kind === "secret"
      ? providerSecretSettings(description).find((setting) => setting.id === sheet.id)
      : undefined;
  const closeSheet = () => setSheet(null);
  const managedCodex = row.driver === "codex" && readCodexSetupMode(instance.config) === "managed";

  const switchInput = {
    instance,
    instanceId,
    provider,
    policy: environment.serverConfig.managedPolicy,
  };
  const offer = codexCliSwitch(switchInput);
  const back = chatGptSwitchBack(switchInput);
  const confirmSwitch = () => {
    const next = offer?.kind === "ready" ? offer.next : back;
    if (!next) return;
    void Dialog.confirm({
      title: m(back ? CHATGPT_SWITCH_BACK.title : CODEX_CLI_SWITCH.title),
      message: back
        ? chatGptSwitchBackPrompt(name, m)
        : codexCliSwitchPrompt(
            { name, environment: environment.label, email: provider?.auth.email?.trim() },
            m,
          ),
      confirmText: m(back ? CHATGPT_SWITCH_BACK.action : CODEX_CLI_SWITCH.action),
      onConfirm: () => {
        void saveNow(next);
      },
    });
  };
  const removalKind = providerInstanceRemovalKind(row);
  const confirmRemoval = () => {
    const { question, consequence } = providerInstanceRemovalPrompt(row, m);
    void Dialog.confirm({
      title: question,
      message: consequence,
      confirmText:
        removalKind === "reset"
          ? gt({ context: "verb, restore the default settings" })`Reset`
          : gt`Remove`,
      destructive: true,
      onConfirm: () => {
        void remove().then((removed) => {
          if (!removed) return;
          setDraft(clearedProviderDraft);
          if (removalKind === "remove" && navigation.isFocused()) {
            leavingRef.current = true;
            leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsProviderAccounts");
          }
        });
      },
    });
  };

  const enableLocked =
    pending || (projectScoped ? projectDenial !== undefined || !canSetProjectEnabled : readOnly);
  const { enablementNote, enableDenial, enablement } = description;
  // Off in some checkouts only: the switch can still turn off the rest.
  const denied = !enablement.enabled && !enablement.mixed && enableDenial !== undefined;
  const status = providerPageStatus(provider, enablement, instance.config, m);
  const signInKey = providerSignInKeyRow({
    description,
    disabled,
    onOpenSecret: ({ id }) => setSheet({ kind: "secret", id }),
  });
  const restartNotice =
    provider && enablement.enabled && !isProviderUpdateActive(provider)
      ? getProviderRestartNotice(provider)
      : null;
  const footer = [
    restartNotice,
    readOnly
      ? gt`This session can view ${{ environment: environment.label }}'s providers but can't change their settings.`
      : undefined,
    denied
      ? enableDenial
      : (enablementNote ??
        (projectScoped && project !== undefined
          ? gt`Changes apply only to ${{ project: project.label }}.`
          : undefined)),
    projectScoped
      ? gt`The settings below apply to the whole environment. Select All projects to change them.`
      : undefined,
  ]
    .filter(Boolean)
    .join("\n");
  const color = normalizeProviderAccentColor(instance.accentColor);

  return (
    <>
      <ProviderPage
        title={name}
        guarded={changed}
        scroll={scroll}
        confirm={
          changed && !locked
            ? { label: gt`Save`, loading: pending, onPress: () => void saveDraft() }
            : undefined
        }
      >
        <SettingsSection title={environment.label} separated footer={footer || undefined}>
          {status.full === null ? (
            <ListRowLayout
              mark={<ProviderStatusDot tone={status.dot} />}
              label={status.text}
              detail={description.versionLabel ?? undefined}
            />
          ) : (
            <ListRow
              mark={<ProviderStatusDot tone={status.dot} />}
              label={status.text}
              detail={description.versionLabel ?? undefined}
              problem={status.line ?? undefined}
              oneLine
              onPress={() => showReason(status.text, status.full!)}
            />
          )}
          <SettingsSwitchRow
            label={gt({ context: "setting state" })`Enabled`}
            value={enablement.enabled}
            disabled={enableLocked || denied || isProviderSwitchFixed(row.driver, provider)}
            onValueChange={(enabled) =>
              projectScoped
                ? setProjectEnabled(enabled && enableDenial === undefined)
                : void saveNow(withProviderEnabled(instance, enabled))
            }
          />
          {enablement.overridden ? (
            <ListActionRow
              icon="arrow.uturn.backward"
              label={gt`Reset to the device setting`}
              detail={
                enablement.deviceEnabled
                  ? gt({ context: "setting state" })`On`
                  : gt({ context: "setting state" })`Off`
              }
              disabled={enableLocked}
              onPress={() => setProjectEnabled(undefined)}
            />
          ) : null}
        </SettingsSection>
        {provider ? (
          <ProviderVersionSection
            environment={environment}
            provider={provider}
            enabled={enablement.enabled || enablement.mixed}
            locked={locked}
          />
        ) : null}
        {!locked && provider && canManageProviderAccount(provider) ? (
          <ProviderAccount environment={environment} provider={provider} signInKey={signInKey} />
        ) : signInKey === null ? null : (
          <SettingsSection title={gt`Account`} footer={signInKey.footer}>
            {signInKey.row}
          </SettingsSection>
        )}
        <ProviderUsageAccess
          provider={provider}
          instance={instance}
          disabled={disabled}
          onApply={(next) => void saveNow(next)}
        />
        {provider?.nativeSessions?.canList === true ? (
          <SettingsSection>
            <SettingsRow
              icon="bubble.left.and.bubble.right"
              label={gt`Native sessions`}
              onPress={() =>
                pushSettingsPage(navigation, "SettingsProviderSessions", {
                  environmentId: environment.environmentId,
                  instanceId,
                  ...(projectIds?.[0] === undefined ? {} : { projectId: projectIds[0] }),
                })
              }
            />
          </SettingsSection>
        ) : null}
        <ProviderProgramSection
          environment={environment}
          provider={provider}
          config={instance.config}
          enabled={enablement.enabled}
          locked={locked}
          footer={
            offer
              ? m(
                  offer.kind === "updateServer"
                    ? CODEX_CLI_SWITCH.updateServer
                    : CODEX_CLI_SWITCH.body,
                )
              : back
                ? m(CHATGPT_SWITCH_BACK.reason)
                : undefined
          }
        >
          {offer?.kind === "ready" || back ? (
            <ListActionRow
              label={m(back ? CHATGPT_SWITCH_BACK.action : CODEX_CLI_SWITCH.title)}
              disabled={disabled}
              onPress={confirmSwitch}
            />
          ) : null}
        </ProviderProgramSection>
        {managedCodex ? null : description.definition === undefined ? (
          <SettingsSection
            title={gt`Runtime`}
            footer={
              (row.driver === "grok" ? provider?.unavailableReason : undefined) ??
              gt`This provider uses ${{ driver: String(row.driver) }}, which this version of Supaterm doesn't include. Its settings are kept.`
            }
          >
            <ListRowLayout label={gt`Driver`} detail={String(row.driver)} />
          </SettingsSection>
        ) : (
          <ProviderConfigSections
            description={description}
            locked={textLocked}
            disabled={disabled}
            draft={draft}
            problems={problems}
            onPlaceSection={placeSection}
            onOpenSecret={({ id }) => setSheet({ kind: "secret", id })}
            onChangeText={changeText}
            onChangeArguments={(rows) =>
              setDraft((current) => withProviderDraftArguments(current, instance, rows))
            }
            onApply={(next) => void saveNow(next)}
          />
        )}
        <ProviderModelsRow
          environment={environment}
          description={description}
          providers={providers}
        />
        <ProviderEnvironmentSection
          description={description}
          disabled={disabled}
          onOpenVariable={(variable) => setSheet({ kind: "variable", name: variable })}
        />
        <SettingsSection title={gt`Appearance`} separated>
          <ListInputRow
            label={gt`Name`}
            accessibilityLabel={gt`Display name`}
            placeholder={description.definition?.label ?? gt`Instance label`}
            value={draft.texts.displayName ?? savedProviderText(instance, "displayName")}
            keyboard="verbatim"
            disabled={textLocked}
            onChangeText={(text) => changeText("displayName", text)}
          />
          <ColorRow
            label={gt`Accent color`}
            value={color}
            canClear
            disabled={disabled}
            saves
            onPick={pickColor}
          />
        </SettingsSection>
        {removalKind === null ? null : (
          <SettingsSection footer={description.removalDenial}>
            <ListActionRow
              icon={removalKind === "reset" ? "arrow.uturn.backward" : "trash"}
              tone="danger"
              label={removalKind === "reset" ? gt`Reset to defaults` : gt`Remove provider`}
              disabled={disabled || description.removalDenial !== undefined}
              onPress={confirmRemoval}
            />
          </SettingsSection>
        )}
      </ProviderPage>
      {secret ? (
        <ProviderSecretSheet
          key={secret.id}
          environment={environment}
          setting={secret}
          onSave={save}
          onClose={closeSheet}
        />
      ) : sheet?.kind === "variable" ? (
        <ProviderVariableSheet
          environment={environment}
          description={description}
          name={sheet.name}
          onSave={save}
          onClose={closeSheet}
        />
      ) : null}
    </>
  );
}
