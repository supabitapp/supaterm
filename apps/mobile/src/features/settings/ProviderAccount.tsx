import { isProviderCheckPending } from "@supaterm/client-runtime/state/provider-instance-display";
import { PROVIDER_DISPLAY_NAMES } from "@supaterm/contracts/model";
import { canSignOutOfAcpAgent } from "@supaterm/client-runtime/acp-sessions";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  CHATGPT_ACCOUNT_HINT,
  CHATGPT_SIGN_OUT_HINT,
  chatGptSignInHint,
  chatGptSignOutWarning,
  savedChatGptAccounts,
  signInChoices,
} from "@supaterm/client-runtime/chatgpt-accounts";
import {
  isDiscoveringSignInMethods,
  isProviderSignedIn,
  isProviderSignInActive,
  plaintextStorageQuestion,
  providerAccountHasContent,
  providerSignOutBlocked,
  providerSignOutNote,
  providerUsesCredentials,
  signsInOutsideApp,
} from "@supaterm/client-runtime/provider-sign-in";
import { useMessages, T, useGT, Var } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import {
  providerInstallStep,
  providerNeedsInstall,
} from "@supaterm/client-runtime/provider-install";
import type { AcpRegistryUrlAuthAction } from "@supaterm/contracts/acpRegistry";
import type { ProviderAuthResponse } from "@supaterm/contracts/providerSetup";
import type { ServerProvider } from "@supaterm/contracts/server";
import { useAtomValue } from "@effect/atom-react";
import { useRef, useState } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { cn } from "../../lib/cn";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { Progress } from "../../components/ui/Progress";
import { RowAction, RowActions, type RowActionItem } from "../../components/ui/RowActions";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { ProblemRow } from "./components/ProblemRow";
import { SettingsSection } from "./components/SettingsSection";
import type { ProviderSignInKeyRow } from "./ProviderFields";
import { type SettingsTarget } from "./settings-environment-filter";

const TERMINAL_CONTROL_SEQUENCE = new RegExp(
  `${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`,
  "g",
);

function providerAvailability(provider: ServerProvider) {
  if (!provider.enabled) return "disabled";
  if (provider.driver !== "acpRegistry" && isProviderCheckPending(provider)) return "checking";
  return provider.installed ? "ready" : "notInstalled";
}

type Entry =
  | { readonly kind: "unavailable"; readonly detail: string }
  | {
      readonly kind: "row";
      readonly status: string | null;
      readonly email?: string | undefined;
      readonly signedInAs?: string | undefined;
    };

export function ProviderAccount({
  environment,
  provider,
  title,
  always = false,
  signInKey = null,
}: {
  readonly environment: Pick<SettingsTarget, "environmentId" | "label">;
  /** Replaces "Account", such as where several environments each have one. */
  readonly title?: string | undefined;
  /** Kept without anything to say or do, where the page would otherwise be empty. */
  readonly always?: boolean;
  readonly signInKey?: ProviderSignInKeyRow | null;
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
  const installation = useEnvironmentQuery(
    providerNeedsInstall(provider) ? serverEnvironment.providerInstallState(target) : null,
  );
  // While an install runs, so the environment's next look at the provider can be told from this one.
  const [checkedDuringInstall, setCheckedDuringInstall] = useState<string | null>(null);
  const megabytes = new Intl.NumberFormat(useFormattingLocale(), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const install = providerInstallStep(
    provider,
    installation.data,
    environment.label,
    checkedDuringInstall,
    megabytes,
    m,
  );
  if (install?.kind === "running" && checkedDuringInstall !== provider.checkedAt) {
    setCheckedDuringInstall(provider.checkedAt);
  }
  const options = {
    reportFailure: false,
    reportDefect: false,
  };
  const start = useAtomCommand(serverEnvironment.startProviderAuth, options);
  const respond = useAtomCommand(serverEnvironment.respondProviderAuth, options);
  const complete = useAtomCommand(serverEnvironment.completeProviderAuth, options);
  const cancel = useAtomCommand(serverEnvironment.cancelProviderAuth, options);
  const startInstall = useAtomCommand(serverEnvironment.startProviderInstall, options);
  const cancelInstall = useAtomCommand(serverEnvironment.cancelProviderInstall, options);
  const logout = useAtomCommand(serverEnvironment.logoutProviderAuth, options);
  const logoutAgent = useAtomCommand(serverEnvironment.logoutAcpRegistry, options);
  const acceptAgentUrl = useAtomCommand(serverEnvironment.acceptAcpRegistryUrlAuth, options);
  const removeMethod = useAtomCommand(serverEnvironment.removeProviderAuthMethod, options);
  const canRemoveMethod = useAtomValue(
    serverEnvironment.removeProviderAuthMethod.permissionAtom(environmentId),
  );
  const providerName = PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver;
  const name = provider.displayName ?? providerName;
  const [pending, setPending] = useState(false);
  const [choosingMethod, setChoosingMethod] = useState(false);
  const pendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState<string | null>(null);
  // The account chosen here, so the status can name it while OpenAI waits for it.
  const [requestedMethod, setRequestedMethod] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    id: "",
    values: {} as Record<string, string>,
  });
  // The environment can't tell whether such an agent is signed in, so only this says it worked.
  const [signedOutOfAgent, setSignedOutOfAgent] = useState(false);
  const state = auth.data;
  const interaction = state?.interaction;
  const draftId = `${state?.flowId ?? ""}:${interaction?.id ?? ""}`;
  const values = draft.id === draftId ? draft.values : {};
  const active = state !== null && isProviderSignInActive(state);
  const signOutBlocked = active ? null : providerSignOutBlocked(provider);
  const signedIn = isProviderSignedIn(provider, state);
  const signOutOfAgent = canSignOutOfAcpAgent(provider);
  const canSignOut =
    !active &&
    (signOutOfAgent || (signedIn && (provider.auth.canLogout ?? provider.setup?.canAuthenticate)));
  const agentAction = active ? undefined : provider.auth.action;
  const isDiscovering = auth.error === null && isDiscoveringSignInMethods(provider, state);
  const needsExternalSetup = signsInOutsideApp(provider, state);
  const url =
    interaction?.type === "browser" || interaction?.type === "deviceCode"
      ? interaction.url
      : state?.authorizationUrl;
  const linkId = `${state?.flowId ?? ""}:${url ?? ""}`;
  const copied = copiedLink === linkId;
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
  const usesCredentials = providerUsesCredentials(provider);
  const methods = signInChoices(state?.methods ?? []);
  const hasSavedAccounts = savedChatGptAccounts(methods).length > 0;
  const signInHint = chatGptSignInHint(state, requestedMethod);
  const signInFailure = state?.phase === "failed" ? state.message : null;
  const failure =
    error ??
    auth.error ??
    installation.error ??
    (install?.kind === "offer" ? install.problem : null) ??
    signInFailure;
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
    if (active) return { kind: "row", status: signInHint === null ? state.message : m(signInHint) };
    if (availability === "disabled") return { kind: "unavailable", detail: gt`Turned off` };
    if (install !== null)
      return {
        kind: "row",
        status: install.kind === "offer" ? gt`Not installed` : install.status,
      };
    if (availability === "checking") return { kind: "unavailable", detail: gt`Checking…` };
    if (availability === "notInstalled") return { kind: "unavailable", detail: gt`Not installed` };
    if (auth.error)
      return { kind: "row", status: gt`Couldn’t load account status.`, signedInAs: email };
    if (loading)
      return {
        kind: "row",
        status: isDiscovering ? gt`Finding sign-in methods…` : gt`Loading account…`,
      };
    if (state?.phase === "cancelled")
      return { kind: "row", status: state.message, signedInAs: email };
    if (signedIn) return { kind: "row", status: gt`Signed in`, email };
    if (signedOutOfAgent) return { kind: "row", status: gt`Signed out` };
    if (needsExternalSetup)
      return { kind: "row", status: gt`Sign in outside ${{ product: "Supaterm" }}` };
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
  const removableMethods = methods.filter((method) => method.canRemove);
  function chooseMethod() {
    if (methods.length <= 1) {
      setRequestedMethod(null);
      void run(() => start(target));
      return;
    }
    setChoosingMethod(true);
  }
  function signOut() {
    if (signOutBlocked !== null) {
      Dialog.alert(gt`Can't sign out`, m(signOutBlocked));
      return;
    }
    const warning = gt`Running threads sharing this sign-in on ${{ environment: environment.label }} will stop. Thread history is kept.`;
    const note = providerSignOutNote(provider, environment.label);
    Dialog.alert(gt`Sign out?`, note === null ? warning : `${warning}\n\n${m(note)}`, [
      { text: gt`Cancel`, style: "cancel" },
      {
        text: gt`Sign out`,
        style: "destructive",
        onPress: () => {
          void run(() => (signOutOfAgent ? logoutAgent(target) : logout(target))).then((done) => {
            if (done && signOutOfAgent) setSignedOutOfAgent(true);
          });
        },
      },
    ]);
  }
  async function openAgentPage({ elicitationId, url: page }: AcpRegistryUrlAuthAction) {
    let accepted = false;
    const sent = await run(async () => {
      const result = await acceptAgentUrl({ environmentId, input: { instanceId, elicitationId } });
      accepted = result._tag === "Success" && result.value.accepted;
      return result;
    });
    if (!sent) return;
    if (!accepted) setError(gt`The authentication request expired.`);
    else if (!(await tryOpenExternalUrl(page, "provider-auth"))) {
      setError(gt`Could not open the sign-in page.`);
    }
  }
  function continueAuthentication(action: AcpRegistryUrlAuthAction) {
    Dialog.alert(gt`Continue authentication`, `${action.message}\n\n${action.url}`, [
      { text: gt`Cancel`, style: "cancel" },
      {
        text: gt({ context: "verb, opens a link" })`Open`,
        onPress: () => void openAgentPage(action),
      },
    ]);
  }
  async function withSignInUrl(act: (link: string) => Promise<boolean>, failure: string) {
    if (!url) return false;
    setError(null);
    if (
      interaction?.type === "browser" &&
      interaction.requiresConsent &&
      !(await send({ type: "browser", action: "accept" }))
    )
      return false;
    const done = await act(url).catch(() => false);
    if (!done) setError(failure);
    return done;
  }
  const entry = accountEntry();
  const namesProvider = name !== providerName && provider.driver !== "acpRegistry";
  const status =
    entry.kind === "unavailable" || !namesProvider
      ? entry
      : { ...entry, status: [providerName, entry.status].filter(Boolean).join(" · ") };
  const flowId = active ? state.flowId : undefined;
  const installOperationId = install?.kind === "running" ? install.operationId : null;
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
    ...(install?.kind === "offer" && !active
      ? [
          {
            id: "install",
            label: install.retry
              ? gt({ context: "verb, installs again after it failed" })`Retry`
              : gt({ context: "verb, installs a provider's program" })`Install`,
            accessibilityLabel: gt`Install ${{ provider: providerName }} on ${{ environment: environment.label }}`,
            disabled: pending || installation.error !== null,
            primary: true,
            onPress: () => void run(() => startInstall(target)),
          },
        ]
      : []),
    ...(installOperationId
      ? [
          {
            id: "cancel-install",
            label: gt`Cancel`,
            accessibilityLabel: gt`Cancel installing ${{ provider: providerName }}`,
            disabled: pending,
            primary: true,
            onPress: () =>
              void run(() =>
                cancelInstall({
                  environmentId,
                  input: { instanceId, operationId: installOperationId },
                }),
              ),
          },
        ]
      : []),
    ...(canSignOut || signOutBlocked !== null
      ? [
          {
            id: "sign-out",
            label: gt`Sign out`,
            accessibilityLabel: gt`Sign out of ${{ provider: name }}`,
            destructive: true,
            disabled: signOutOfAgent ? pending : disabled || state === null,
            onPress: signOut,
          },
        ]
      : []),
    ...(!active && !choosingMethod
      ? removableMethods.map((method) => ({
          id: `remove:${method.id}`,
          label: gt`Remove incomplete ${{ method: method.name }}`,
          accessibilityLabel: gt`Remove incomplete ${{ provider: name }} connection ${{ method: method.name }}`,
          destructive: true,
          disabled: disabled || !canRemoveMethod,
          onPress: () => {
            if (disabled || !canRemoveMethod) return;
            void Dialog.confirm({
              title: gt`Remove this incomplete connection?`,
              message: gt`${{ connection: method.name }} is removed from ${{ environment: environment.label }}. You can sign in with that account again.`,
              confirmText: gt`Remove`,
              destructive: true,
              onConfirm: () =>
                void run(() =>
                  removeMethod({ environmentId, input: { instanceId, methodId: method.id } }),
                ),
            });
          },
        }))
      : []),
  ];
  const showsCallback =
    Boolean(url) && (interaction?.type === "browser" ? interaction.acceptsCallback : !interaction);
  const callbackReady = Boolean(values.callback?.trim());
  if (
    !always &&
    failure === null &&
    install === null &&
    !agentAction &&
    !canSignOut &&
    !signOutBlocked &&
    !providerAccountHasContent(provider, state) &&
    signInKey === null
  )
    return null;
  const answersInteraction =
    interaction?.type === "terminal" || interaction?.type === "credentials";
  return (
    <SettingsSection
      title={title ?? gt`Account`}
      footer={
        install?.kind === "offer"
          ? install.note
          : chatGptSignOutWarning(state) !== null
            ? m(CHATGPT_SIGN_OUT_HINT)
            : hasSavedAccounts && (showSignIn || choosingMethod)
              ? m(CHATGPT_ACCOUNT_HINT)
              : availability === "notInstalled" && install === null && !active
                ? gt`Install on this environment in web or desktop Settings → Providers.`
                : signInKey?.footer
      }
    >
      <ProviderAccountRow
        provider={provider}
        name={name}
        iconLabel={namesProvider && entry.kind === "unavailable" ? providerName : undefined}
        entry={status}
        actions={actions}
        loading={loading}
      />
      {failure === null ? null : (
        <ProblemRow
          title={
            install?.kind === "offer"
              ? gt`Installation failed`
              : signInFailure === null || error !== null
                ? gt`Something went wrong`
                : gt`Sign-in failed`
          }
          reason={failure}
        />
      )}
      {install?.kind === "running" ? (
        <Progress
          className="pr-4 pb-3 pl-13"
          percent={install.percent ?? undefined}
          label={gt`Installing ${{ provider: providerName }}`}
        />
      ) : null}
      {agentAction ? (
        <SettingsActionRow
          icon="globe"
          label={gt`Continue authentication`}
          disabled={pending}
          onPress={() => continueAuthentication(agentAction)}
        />
      ) : null}
      {choosingMethod && !active ? (
        <>
          {methods.map((method) => (
            <SettingsActionRow
              key={method.id}
              icon="person.crop.circle"
              label={method.name}
              accessibilityLabel={gt`Sign in to ${{ provider: name }} with ${{ method: method.name }}`}
              disabled={disabled}
              onPress={() => {
                setChoosingMethod(false);
                setRequestedMethod(method.id);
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
        </>
      ) : null}
      {interaction?.type === "plaintextStorage"
        ? [
            <Text key="question" className="px-4 py-3 text-foreground">
              {m(plaintextStorageQuestion(name, environment.label))}
            </Text>,
            <SettingsActionRow
              key="allow"
              icon="doc.text"
              label={gt`Save without encryption`}
              disabled={disabled}
              onPress={() => void send({ type: "plaintextStorage", allow: true })}
            />,
            <SettingsActionRow
              key="decline"
              icon="xmark"
              label={gt`Don't save`}
              disabled={disabled}
              onPress={() => void send({ type: "plaintextStorage", allow: false })}
            />,
          ]
        : null}
      {(interaction && interaction.type !== "plaintextStorage") || url ? (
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
                  onPress={() => {
                    void withSignInUrl(
                      (link) => tryOpenExternalUrl(link, "provider-auth"),
                      gt`Could not open the sign-in page.`,
                    );
                  }}
                />
              ) : null}
              {url ? (
                <Button
                  size="compact"
                  icon={copied ? "checkmark" : "doc.on.doc"}
                  label={copied ? gt`Copied` : gt`Copy link`}
                  disabled={disabled}
                  onPress={() => {
                    void withSignInUrl(tryCopyTextWithHaptic, gt`Could not copy`).then((done) => {
                      if (done) setCopiedLink(linkId);
                    });
                  }}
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
      {active ? null : signInKey?.row}
    </SettingsSection>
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
              <ProviderStatusLine live name={name} status={row.status} email={row.email} />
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
  email,
  live,
}: {
  readonly name: string;
  readonly status: string;
  readonly email?: string | undefined;
  readonly live?: boolean;
}) {
  return (
    <View className="flex-row items-center gap-1.5">
      <Text
        accessibilityLiveRegion={live ? "polite" : undefined}
        textRole="footnote"
        numberOfLines={email ? 1 : undefined}
        className={cn(email ? "shrink-0" : "flex-1", "text-foreground-muted")}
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
