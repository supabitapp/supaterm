import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { isProviderCheckPending } from "@supaterm/client-runtime/state/provider-instance-display";
import * as Dialog from "../../components/ui/Dialog";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import { hasMcpGateway } from "@supaterm/client-runtime/tools-settings";
import {
  AuthProvidersManageScope,
  isManagedDriverAllowed,
  PROVIDER_DISPLAY_NAMES,
  type ProviderAuthResponse,
  type ServerProvider,
} from "@supaterm/contracts";
import { useAtomValue } from "@effect/atom-react";
import { Fragment, useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { RowAction, RowActions, type RowActionItem } from "../../components/ui/RowActions";
import { ProviderIcon } from "../../components/ProviderIcon";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { SettingsNote } from "./components/SettingsNote";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { AddClaudeAccount, ClaudeAccount, ClaudeAccountForm } from "./ClaudeAccounts";
import { CLAUDE_DRIVER } from "./claude-accounts";
import { ProviderMcpNotices } from "./McpServerNotices";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";
import { useGT, T, Var, useMessages } from "gt-react-native";
const TERMINAL_CONTROL_SEQUENCE = new RegExp(
  `${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`,
  "g",
);
export function SettingsProviderAccountsRouteScreen() {
  const gt = useGT();
  const environmentMenu = useSettingsEnvironmentMenu();
  const { selectedTargets, configPending } = useSettingsEnvironmentFilter();
  const permittedEnvironments = useEnvironmentsWithScope(selectedTargets, AuthProvidersManageScope);
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const insets = useSafeAreaInsets();
  return (
    <SettingsScreen title={gt`Providers`} menus={[environmentMenu]}>
      <ScreenScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        <SettingsNote>
          <T>Accounts are saved on the environment that runs your agents.</T>
        </SettingsNote>
        {selectedTargets.length === 0 ? (
          <SettingsNote>
            {configPending ? (
              <T>Loading…</T>
            ) : (
              <T>Select a connected environment with the filter above.</T>
            )}
          </SettingsNote>
        ) : (
          selectedTargets.map((environment) => (
            <Fragment key={environment.environmentId}>
              {environment.serverConfig.environment.capabilities.agentMcpServerUpdates &&
              !hasMcpGateway(environment) ? (
                <ProviderMcpNotices target={environment} />
              ) : null}
              {!permittedEnvironments.has(environment.environmentId) ? (
                <SettingsSection title={environment.label}>
                  <ListRowLayout
                    label={<T>Limited permissions</T>}
                    description={gt`This session can view ${{ environment: environment.label }}'s providers but can't change their settings.`}
                  />
                </SettingsSection>
              ) : (
                <EnvironmentProviders
                  environment={environment}
                  providers={(providersByEnvironment.get(environment.environmentId) ?? []).filter(
                    (provider) =>
                      isManagedDriverAllowed(
                        environment.serverConfig.managedPolicy,
                        provider.driver,
                      ),
                  )}
                />
              )}
            </Fragment>
          ))
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
function providerAvailability(provider: ServerProvider) {
  if (!provider.enabled) return "disabled";
  if (provider.driver !== "acpRegistry" && isProviderCheckPending(provider)) return "checking";
  return provider.installed ? "ready" : "notInstalled";
}
function canManageProvider(provider: ServerProvider) {
  return (
    provider.setup?.canAuthenticate === true ||
    (provider.driver === "acpRegistry" && provider.installed)
  );
}

function EnvironmentProviders({
  environment,
  providers,
}: {
  readonly environment: SettingsTarget;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const gt = useGT();
  const accounts = providers.filter(canManageProvider);
  const ready = (provider: ServerProvider) => providerAvailability(provider) === "ready";
  const rows = [
    ...accounts.filter(ready),
    // Claude on an older server has no in-app sign-in; each account is its own instance on a signed-in config folder.
    ...providers.filter(
      (provider) => provider.driver === CLAUDE_DRIVER && !canManageProvider(provider),
    ),
    ...accounts.filter((provider) => !ready(provider)),
  ];
  const footer = [
    rows.some((provider) => providerAvailability(provider) === "disabled")
      ? gt`Enable in web or desktop Settings → Providers.`
      : null,
    rows.some((provider) => providerAvailability(provider) === "notInstalled")
      ? gt`Install on this environment in web or desktop Settings → Providers.`
      : null,
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <>
      <SettingsSection
        title={environment.label}
        separated
        separatorInset="text"
        footer={footer || undefined}
      >
        {rows.map((provider) =>
          canManageProvider(provider) ? (
            <ProviderAccount
              key={provider.instanceId}
              environment={environment}
              provider={provider}
            />
          ) : (
            <ClaudeAccount
              key={provider.instanceId}
              environment={environment}
              provider={provider}
            />
          ),
        )}
        {rows.length === 0 ? (
          <ListRowLayout
            label={<T>No accounts to connect</T>}
            meta={
              <Text textRole="footnote" className="text-foreground-muted">
                <T>Add a provider in web or desktop Settings → Providers.</T>
              </Text>
            }
          />
        ) : null}
      </SettingsSection>
      <AddClaudeAccount environment={environment} />
    </>
  );
}

type Entry =
  | { readonly kind: "unavailable"; readonly detail: string }
  | {
      readonly kind: "row";
      readonly status: string | null;
      readonly tone?: "danger";
      readonly email?: string | undefined;
      readonly signedInAs?: string | undefined;
    };

function ProviderAccount({
  environment,
  provider,
}: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
}) {
  const m = useMessages();
  const gt = useGT();
  const environmentId = environment.environmentId;
  const instanceId = provider.instanceId;
  const target = {
    environmentId,
    input: {
      instanceId,
    },
  };
  const auth = useEnvironmentQuery(serverEnvironment.providerAuthState(target));
  const options = {
    reportFailure: false,
    reportDefect: false,
  };
  const start = useAtomCommand(serverEnvironment.startProviderAuth, options);
  const respond = useAtomCommand(serverEnvironment.respondProviderAuth, options);
  const complete = useAtomCommand(serverEnvironment.completeProviderAuth, options);
  const cancel = useAtomCommand(serverEnvironment.cancelProviderAuth, options);
  const logout = useAtomCommand(serverEnvironment.logoutProviderAuth, options);
  const removeMethod = useAtomCommand(serverEnvironment.removeProviderAuthMethod, options);
  const canRemoveMethod = useAtomValue(
    serverEnvironment.removeProviderAuthMethod.permissionAtom(environmentId),
  );
  const providerName = PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver;
  const name = provider.displayName ?? providerName;
  const [pending, setPending] = useState(false);
  const [choosingMethod, setChoosingMethod] = useState(false);
  const [editingFolders, setEditingFolders] = useState(false);
  const pendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    id: "",
    values: {} as Record<string, string>,
  });
  const state = auth.data;
  const interaction = state?.interaction;
  const draftId = `${state?.flowId ?? ""}:${interaction?.id ?? ""}`;
  const values = draft.id === draftId ? draft.values : {};
  const active =
    state?.phase === "starting" || state?.phase === "waiting" || state?.phase === "verifying";
  const signedIn =
    provider.auth.status === "authenticated" ||
    (provider.auth.status === "unknown" && state?.phase === "succeeded");
  const isDiscovering =
    provider.driver === "acpRegistry" &&
    !active &&
    !signedIn &&
    !auth.error &&
    state?.methods === undefined;
  const needsExternalSetup =
    !active &&
    !signedIn &&
    (provider.setup?.canAuthenticate === false ||
      (provider.driver === "acpRegistry" && state?.methods?.length === 0));
  const url =
    interaction?.type === "browser" || interaction?.type === "deviceCode"
      ? interaction.url
      : state?.authorizationUrl;
  const disabled = pending || auth.error !== null || isDiscovering;
  const availability = providerAvailability(provider);
  const unavailable = availability !== "ready";
  const loading = !unavailable && !auth.error && (state === null || isDiscovering);
  const showSignIn =
    !active &&
    !unavailable &&
    !needsExternalSetup &&
    provider.setup?.canAuthenticate !== false &&
    !choosingMethod &&
    !loading &&
    !auth.error;
  const usesCredentials =
    provider.driver === "antigravity" &&
    (provider.auth.type === "gemini-api-key" || provider.auth.type === "agent-platform");
  function signInLabels() {
    if (pending)
      return {
        label: gt`Working…`,
        accessibilityLabel: gt`Working on ${{ provider: name }} sign-in`,
      };
    if (signedIn)
      return {
        label: gt`Change account`,
        accessibilityLabel: gt`Change ${{ provider: name }} account`,
      };
    if (state?.phase === "failed" || state?.phase === "cancelled")
      return {
        label: gt`Retry sign-in`,
        accessibilityLabel: gt`Retry ${{ provider: name }} sign-in`,
      };
    if (usesCredentials)
      return {
        label: gt`Connect`,
        accessibilityLabel: gt`Connect to ${{ provider: name }}`,
      };
    return {
      label: gt`Sign in`,
      accessibilityLabel: gt`Sign in to ${{ provider: name }}`,
    };
  }
  function accountEntry(): Entry {
    const email = signedIn && provider.auth.email?.trim() ? provider.auth.email : undefined;
    if (active) return { kind: "row", status: state.message };
    if (availability === "disabled")
      return { kind: "unavailable", detail: gt({ context: "provider status" })`Disabled` };
    if (availability === "checking") return { kind: "unavailable", detail: gt`Checking…` };
    if (availability === "notInstalled") return { kind: "unavailable", detail: gt`Not installed` };
    if (auth.error)
      return { kind: "row", status: gt`Couldn’t load account status.`, signedInAs: email };
    if (loading)
      return {
        kind: "row",
        status: isDiscovering ? gt`Finding sign-in methods…` : gt`Loading account…`,
      };
    if (state?.phase === "failed")
      return { kind: "row", status: state.message, tone: "danger", signedInAs: email };
    if (state?.phase === "cancelled")
      return { kind: "row", status: state.message, signedInAs: email };
    if (signedIn) return { kind: "row", status: gt`Signed in`, email };
    if (needsExternalSetup)
      return { kind: "row", status: gt`Follow the provider’s setup guide to sign in.` };
    if (choosingMethod) return { kind: "row", status: gt`Choose how to sign in below.` };
    if (usesCredentials) return { kind: "row", status: gt`Connect to load models.` };
    return { kind: "row", status: gt`Not signed in` };
  }
  async function run(command: () => Promise<AtomCommandResult<unknown, unknown>>) {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    const result = await command();
    pendingRef.current = false;
    setPending(false);
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error
          ? (errorDisplayMessage(failure, m) ?? failure.message)
          : gt`Could not update provider sign-in.`,
      );
    }
    return false;
  }
  function send(response: ProviderAuthResponse) {
    if (!state?.flowId || !interaction) return Promise.resolve(false);
    return run(() =>
      respond({
        environmentId,
        input: {
          instanceId,
          flowId: state.flowId!,
          interactionId: interaction.id,
          response,
        },
      }),
    );
  }
  function clearDraft(sent: boolean) {
    if (sent)
      setDraft({
        id: "",
        values: {},
      });
  }
  const callbackIsCode = interaction?.type === "browser" && interaction.callbackKind === "code";
  function field(name: string, label: string, secret: boolean) {
    const oneTimeCode = name === "callback" && callbackIsCode;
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
          secureTextEntry={secret}
          autoComplete={oneTimeCode ? "off" : undefined}
          textContentType={oneTimeCode ? "none" : undefined}
          importantForAutofill={oneTimeCode ? "no" : undefined}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType={name === "callback" ? "url" : "default"}
          editable={!disabled}
          maxLength={secret && interaction?.type === "terminal" ? 4_095 : 16_384}
          value={values[name] ?? ""}
          onChangeText={(value) =>
            setDraft({
              id: draftId,
              values: {
                ...values,
                [name]: value,
              },
            })
          }
        />
      </View>
    );
  }
  const removableMethods = (state?.methods ?? []).filter((method) => method.canRemove);
  function chooseMethod() {
    const methods = state?.methods ?? [];
    if (methods.length <= 1 && removableMethods.length === 0) {
      void run(() => start(target));
      return;
    }
    setChoosingMethod(true);
  }
  function openSignInPage() {
    if (!url) return;
    void (async () => {
      if (
        interaction?.type === "browser" &&
        interaction.requiresConsent &&
        !(await send({
          type: "browser",
          action: "accept",
        }))
      )
        return;
      if (!(await tryOpenExternalUrl(url, "provider-auth")))
        setError(gt`Could not open the sign-in page.`);
    })().catch(() => setError(gt`Could not open the sign-in page.`));
  }
  const entry = accountEntry();
  const namesProvider = name !== providerName && provider.driver !== "acpRegistry";
  const status =
    entry.kind === "unavailable" || !namesProvider
      ? entry
      : { ...entry, status: [providerName, entry.status].filter(Boolean).join(" · ") };
  const flowId = active ? state.flowId : undefined;
  const documentationUrl = needsExternalSetup ? provider.setup?.documentationUrl : undefined;
  const actions: RowActionItem[] = [
    ...(flowId
      ? [
          {
            id: "cancel-flow",
            label: gt`Cancel sign-in`,
            accessibilityLabel: gt`Cancel ${{ provider: name }} sign-in`,
            disabled,
            primary: true,
            onPress: () => {
              void run(() =>
                cancel({
                  environmentId,
                  input: {
                    instanceId,
                    flowId,
                  },
                }),
              );
            },
          },
        ]
      : []),
    ...(choosingMethod && !active
      ? [
          {
            id: "cancel-choice",
            label: gt`Cancel`,
            accessibilityLabel: gt`Cancel ${{ provider: name }} sign-in`,
            primary: true,
            onPress: () => setChoosingMethod(false),
          },
        ]
      : []),
    ...(showSignIn
      ? [
          {
            id: "sign-in",
            ...signInLabels(),
            disabled,
            primary: pending || !signedIn,
            onPress: chooseMethod,
          },
        ]
      : []),
    ...(!active && !unavailable && auth.error
      ? [
          {
            id: "retry",
            label: gt`Retry`,
            accessibilityLabel: gt`Retry loading ${{ provider: name }} account`,
            primary: true,
            onPress: auth.refresh,
          },
        ]
      : []),
    ...(documentationUrl
      ? [
          {
            id: "docs",
            label: gt`Open docs`,
            accessibilityLabel: gt`Open ${{ provider: name }} setup docs`,
            primary: !unavailable,
            onPress: () => {
              void tryOpenExternalUrl(documentationUrl).then((opened) => {
                if (!opened) setError(gt`Could not open the provider docs.`);
              });
            },
          },
        ]
      : []),
    ...(provider.driver === CLAUDE_DRIVER && !active && !choosingMethod
      ? [
          {
            id: "folders",
            label: gt`Config and plugin folders`,
            onPress: () => setEditingFolders(true),
          },
        ]
      : []),
    ...(!active && signedIn && (provider.auth.canLogout ?? provider.setup?.canAuthenticate)
      ? [
          {
            id: "sign-out",
            label: gt`Sign out`,
            accessibilityLabel: gt`Sign out of ${{ provider: name }}`,
            destructive: true,
            disabled: disabled || state === null,
            onPress: () =>
              Dialog.alert(
                gt`Sign out?`,
                gt`Running threads sharing this sign-in on ${{ environment: environment.label }} will stop. Thread history is kept.`,
                [
                  {
                    text: gt`Cancel`,
                    style: "cancel",
                  },
                  {
                    text: gt`Sign out`,
                    style: "destructive",
                    onPress: () => {
                      void run(() => logout(target));
                    },
                  },
                ],
              ),
          },
        ]
      : []),
  ];
  const editing = editingFolders && !active && !choosingMethod;
  const showsCallback =
    Boolean(url) && (interaction?.type === "browser" ? interaction.acceptsCallback : !interaction);
  const callbackReady = Boolean(values.callback?.trim());
  const answersInteraction =
    interaction?.type === "terminal" || interaction?.type === "credentials";
  const flowError = error ?? auth.error;
  return (
    <>
      <ProviderAccountRow
        provider={provider}
        name={name}
        iconLabel={namesProvider && entry.kind === "unavailable" ? providerName : undefined}
        entry={status}
        actions={editing ? [] : actions}
        loading={loading && !editing}
      />
      {choosingMethod && !active ? (
        <>
          {state?.methods?.map((method) => (
            <SettingsActionRow
              key={method.id}
              icon="person.crop.circle"
              label={method.name}
              accessibilityLabel={gt`Sign in to ${{ provider: name }} with ${{ method: method.name }}`}
              disabled={disabled}
              onPress={() => {
                setChoosingMethod(false);
                void run(() =>
                  start({
                    environmentId,
                    input: {
                      instanceId,
                      methodId: method.id,
                    },
                  }),
                );
              }}
            />
          ))}
          {removableMethods.length > 0 ? <ListRowSeparator hasLeading /> : null}
          {removableMethods.map((method) => (
            <SettingsActionRow
              key={`remove:${method.id}`}
              icon="trash"
              tone="danger"
              label={gt`Remove incomplete ${{ method: method.name }}`}
              accessibilityLabel={gt`Remove incomplete ${{ provider: name }} connection ${{ method: method.name }}`}
              disabled={disabled || !canRemoveMethod}
              onPress={() => {
                setChoosingMethod(false);
                void run(() =>
                  removeMethod({
                    environmentId,
                    input: {
                      instanceId,
                      methodId: method.id,
                    },
                  }),
                );
              }}
            />
          ))}
        </>
      ) : null}
      {interaction || url || flowError ? (
        <View className="gap-3 pr-4 pb-3 pl-13">
          {interaction?.type === "deviceCode" ? (
            <Text selectable textRole="body" className="text-foreground">
              <T>
                Enter code <Var>{interaction.userCode}</Var> on the sign-in page.
              </T>
            </Text>
          ) : null}
          {interaction?.type === "terminal" ? (
            <>
              <ScrollView className="max-h-64" nestedScrollEnabled>
                <Text selectable className="font-mono text-sm text-foreground">
                  {interaction.output.replace(TERMINAL_CONTROL_SEQUENCE, "")}
                </Text>
              </ScrollView>
              {field("input", gt`Terminal response`, true)}
            </>
          ) : null}
          {interaction?.type === "credentials"
            ? interaction.fields.map((entry) => (
                <View key={entry.name}>{field(entry.name, entry.label, entry.secret)}</View>
              ))
            : null}
          {showsCallback ? (
            <>
              <Text textRole="footnote" className="text-foreground-muted">
                <T>If the browser can’t open the final page, paste its full address below.</T>
              </Text>
              {callbackIsCode
                ? field("callback", gt`Paste the code`, true)
                : field("callback", gt`Return URL`, false)}
            </>
          ) : null}
          {flowError ? (
            <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
              {flowError}
            </Text>
          ) : null}
          {answersInteraction || url ? (
            <View className="flex-row flex-wrap gap-2">
              {interaction?.type === "terminal" ? (
                <Button
                  size="compact"
                  tone="primary"
                  label={gt`Send response`}
                  disabled={disabled}
                  onPress={() => {
                    void send({
                      type: "terminal",
                      data: `${values.input ?? ""}\r`,
                    }).then(clearDraft);
                  }}
                />
              ) : null}
              {interaction?.type === "credentials" ? (
                <Button
                  size="compact"
                  tone="primary"
                  label={gt`Connect`}
                  disabled={disabled}
                  onPress={() => {
                    void send({
                      type: "credentials",
                      values,
                    }).then(clearDraft);
                  }}
                />
              ) : null}
              {url ? (
                <Button
                  size="compact"
                  tone={
                    answersInteraction || (showsCallback && callbackReady) ? "secondary" : "primary"
                  }
                  label={gt`Open sign-in page`}
                  accessibilityLabel={gt`Open ${{ provider: name }} sign-in page`}
                  disabled={disabled}
                  onPress={openSignInPage}
                />
              ) : null}
              {showsCallback ? (
                <Button
                  size="compact"
                  tone={callbackReady ? "primary" : "secondary"}
                  label={gt`Continue`}
                  disabled={disabled || !callbackReady}
                  onPress={() => {
                    if (!state?.flowId) return;
                    void run(() =>
                      complete({
                        environmentId,
                        input: {
                          instanceId,
                          flowId: state.flowId!,
                          callbackUrl: values.callback!,
                        },
                      }),
                    ).then(clearDraft);
                  }}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
      {editing ? (
        <View className="pt-2 pr-4 pb-3 pl-13">
          <ClaudeAccountForm
            environment={environment}
            instanceId={instanceId}
            onDone={() => setEditingFolders(false)}
          />
        </View>
      ) : null}
    </>
  );
}
function ProviderAccountRow({
  provider,
  name,
  iconLabel,
  entry,
  actions,
  loading,
}: {
  readonly provider: ServerProvider;
  readonly name: string;
  readonly iconLabel: string | undefined;
  readonly entry: Entry;
  readonly actions: readonly RowActionItem[];
  readonly loading: boolean;
}) {
  const gt = useGT();
  const stacked = useWindowDimensions().fontScale >= 1.5;
  const stackedPill = stacked && !loading ? actions.find((action) => action.primary) : undefined;
  const row = entry.kind === "row" ? entry : undefined;
  return (
    <ListRowLayout
      leading={
        <View
          accessible={Boolean(iconLabel)}
          accessibilityRole={iconLabel ? "image" : undefined}
          accessibilityLabel={iconLabel}
          importantForAccessibility={iconLabel ? "yes" : "no-hide-descendants"}
        >
          <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={22} />
        </View>
      }
      label={name}
      disabled={entry.kind === "unavailable"}
      detail={entry.kind === "unavailable" ? entry.detail : undefined}
      meta={
        row?.status || stackedPill ? (
          <>
            {row?.status ? (
              <ProviderStatusLine
                live
                name={name}
                status={row.status}
                tone={row.tone}
                email={row.email}
              />
            ) : null}
            {row?.signedInAs ? (
              <ProviderStatusLine name={name} status={gt`Signed in`} email={row.signedInAs} />
            ) : null}
            {stackedPill ? (
              <RowAction
                label={stackedPill.label}
                accessibilityLabel={stackedPill.accessibilityLabel}
                tone={stackedPill.destructive ? "danger" : undefined}
                disabled={stackedPill.disabled}
                className="my-0 max-w-full self-start"
                onPress={stackedPill.onPress}
              />
            ) : null}
          </>
        ) : undefined
      }
      accessory={
        loading ? (
          <AppActivityIndicator
            accessibilityLabel={gt`Loading ${{ provider: name }} account`}
            colorClassName="accent-icon"
          />
        ) : (
          <RowActions
            name={name}
            actions={actions.filter((action) => action !== stackedPill)}
            menuOnly
          />
        )
      }
    />
  );
}
function ProviderStatusLine({
  name,
  status,
  tone,
  email,
  live,
}: {
  readonly name: string;
  readonly status: string;
  readonly tone?: "danger" | undefined;
  readonly email?: string | undefined;
  readonly live?: boolean;
}) {
  return (
    <View className="flex-row items-center gap-1.5">
      <Text
        accessibilityLiveRegion={live ? "polite" : undefined}
        textRole="footnote"
        numberOfLines={email ? 1 : undefined}
        className={cn(
          email ? "shrink-0" : "flex-1",
          tone === "danger" ? "text-danger-foreground" : "text-foreground-muted",
        )}
      >
        {status}
      </Text>
      {email ? (
        <ProviderAccountEmail key={email} name={name} status={status} email={email} />
      ) : null}
    </View>
  );
}
function ProviderAccountEmail({
  name,
  status,
  email,
}: {
  readonly name: string;
  readonly status: string;
  readonly email: string;
}) {
  const gt = useGT();
  const [revealed, setRevealed] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[name, status, revealed ? email : null].filter(Boolean).join(", ")}
      accessibilityHint={revealed ? gt`Hides the account email` : gt`Reveals the account email`}
      hitSlop={{ top: 14, bottom: 15, left: 8, right: 8 }}
      onPress={() => setRevealed((value) => !value)}
      className="min-w-0 shrink flex-row items-center gap-1.5 active:opacity-70"
    >
      <Text
        textRole="footnote"
        numberOfLines={1}
        ellipsizeMode="middle"
        className="shrink text-foreground-muted"
      >
        {`· ${revealed ? email : "••••••@••••••"}`}
      </Text>
      <SymbolView
        name={revealed ? "eye.slash" : "eye"}
        size={14}
        tintColorClassName="accent-icon-muted"
      />
    </Pressable>
  );
}
