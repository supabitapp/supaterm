import { View } from "react-native";
import { providerUpdateCheckFailed } from "@supaterm/client-runtime/provider-update";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  refusedUpdateReason,
  serverUpdateFailureText,
  splitMoreInfoLink,
} from "@supaterm/client-runtime/state/server";
import * as Dialog from "../../components/ui/Dialog";
import { useAtom, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  connectionErrorText,
  connectionRouteId,
  connectionRoutes,
  type EnvironmentPresentation,
  hostFreezeNotice,
} from "@supaterm/client-runtime/connection";
import {
  environmentDraftAtom,
  renamingAtom,
  savingNameAtom,
} from "@supaterm/client-runtime/environment-editing";
import { environmentNameToSave } from "@supaterm/client-runtime/environment-identity";
import {
  ENVIRONMENT_ACTIONS,
  type EnvironmentNote,
  environmentPageActions,
} from "@supaterm/client-runtime/environment-page";
import { offersLinkedEnvironments } from "@supaterm/client-runtime/link-request";
import { firstSentence } from "@supaterm/client-runtime/provider-page-text";
import { AuthAccessReadScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ServerProvider } from "@supaterm/contracts/server";
import { managedUpdatesDenial } from "@supaterm/client-runtime/contract-labels";
import { settlePromise, squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import { sessionPermissionsUnavailableMessage } from "@supaterm/shared/authScopeOptions";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRef, useState } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { RowAction } from "../../components/ui/RowActions";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { appAtomRegistry } from "../../state/atom-registry";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { EnvironmentConnectionSection } from "./EnvironmentConnectionSection";
import { EnvironmentRoutesSection } from "./EnvironmentRoutesSection";
import { OutdatedServerUpdateSection } from "./OutdatedServerUpdateSection";
import { SharedThreadsSection } from "./SharedThreadsSection";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ListRow } from "../../components/ui/ListRow";
import { SettingsNote } from "./components/SettingsNote";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import {
  useEnvironmentAccess,
  useEnvironmentActions,
  useEnvironmentMcpUrl,
  useSaveEnvironmentIdentity,
} from "./environmentActions";
import { EnvironmentHeader } from "./EnvironmentHeader";
import { EnvironmentIconPicker } from "./EnvironmentIconPicker";
import { EnvironmentRoutesSection } from "./EnvironmentRoutesSection";
import { useEnvironmentUpdate } from "./useEnvironmentUpdate";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { isProviderCheckPending } from "@supaterm/client-runtime/state/provider-instance-display";

/** One saved environment: the machine on top, then only what belongs to it. */
export function SettingsEnvironmentDetailRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId }>) {
  const { environmentId } = route.params;
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  if (presentation === null) {
    return (
      <SettingsScreen title="">
        <Text className="p-5 text-base text-foreground-muted">
          <T>This environment is no longer saved on this device.</T>
        </Text>
      </SettingsScreen>
    );
  }
  return <Environment key={environmentId} presentation={presentation} />;
}
function Environment({ presentation }: { readonly presentation: EnvironmentPresentation }) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const connections = useRemoteConnections();
  const showReason = useReasonAlert();
  const runAction = useEnvironmentActions();
  const saveIdentity = useSaveEnvironmentIdentity();
  const { entry, connection, serverConfig } = presentation;
  const { environmentId, label } = entry.target;
  const outdated = entry.serverUpdateRequired === true;
  const access = useEnvironmentAccess(environmentId, presentation);
  const { connected } = access;
  const { state, diagnosis } = useConnectionDiagnosis(environmentId, presentation);
  const mcpUrl = useEnvironmentMcpUrl(presentation, connected);
  const {
    view: update,
    check,
    install,
  } = useEnvironmentUpdate({ environmentId, label, connected, outdated });

  const renaming = useAtomValue(renamingAtom(environmentId)) && access.canRename;
  const saving = useAtomValue(savingNameAtom(environmentId));
  const pageRef = useRef<ViewInstance>(null);
  const [draggedRoute, setDraggedRoute] = useState<string | null>(null);
  const dragging = connectionRoutes(entry).some(
    ({ target }) => connectionRouteId(target) === draggedRoute,
  );
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const session = useAtomValue(environmentSession.sessionStateValueAtom(environmentId));
  const sessionResult = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const updateState = useAtomValue(serverEnvironment.updateStateAtom(environmentId));
  const outdated =
    useAtomValue(environmentPresentations.presentationAtom(environmentId))?.entry
      .serverUpdateRequired === true;
  const updateServer = useAtomCommand(serverEnvironment.updateServer);
  const updateProvider = useAtomCommand(serverEnvironment.updateProvider);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders);
  const [pending, setPending] = useState<string | null>(null);
  const pendingRef = useRef(false);
  const [updatingProviders, setUpdatingProviders] = useState<
    ReadonlySet<ServerProvider["instanceId"]>
  >(() => new Set());
  const updatingProvidersRef = useRef(new Set<ServerProvider["instanceId"]>());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [releaseCheck, checkRelease] = useAtom(environmentReleaseCheckAtom(environmentId), {
    mode: "promiseExit",
  });
  const release = releaseCheckValue(releaseCheck);

  const connected = environment?.isEnabled === true && environment.connectionState === "connected";
  const allowed =
    !AsyncResult.isFailure(sessionResult) && canMaintainEnvironment(session, connected);
  const running = updateState.status === "running";
  const providerBusy =
    config?.providers.some(
      (provider) =>
        provider.updateState?.status === "running" || provider.updateState?.status === "queued",
    ) ?? false;
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  // Provider updates run concurrently on the server; only environment-wide actions wait for them.
  const providerUpdateBlocked = !connected || pending !== null || running;
  const busy = providerUpdateBlocked || providerBusy || updatingProviders.size > 0;
  const disabled = !allowed || busy;
  const version = config?.environment.serverVersion;
  const checkedRelease = release?.fromVersion === version ? release : null;
  const capabilities = config?.environment.capabilities;
  const managedPolicy = config?.managedPolicy;
  const supportUrl = managedPolicy?.supportUrl;
  const updatesDenial = managedUpdatesDenial(managedPolicy, messages);
  const enabledProviders = config?.providers.filter((provider) => provider.enabled) ?? [];
  const versionNotes = Boolean(
    managedPolicy || updatesDenial || running || updateState.status === "failed" || checkedRelease,
  );
  const parsedError = error ? splitMoreInfoLink(error) : null;
  const refusal = checkedRelease?.targetVersion
    ? refusedUpdateReason(config, checkedRelease.targetVersion)
    : null;
  const updateFailure =
    updateState.status === "failed"
      ? splitMoreInfoLink(serverUpdateFailureText(updateState, messages))
      : refusal !== null
        ? splitMoreInfoLink(refusal)
        : null;
  const showDetails = (title: string, reason: string, traceId: string | null) =>
    Dialog.alert(title, traceId === null ? reason : `${reason}\n\n${gt`Trace ID:`} ${traceId}`, [
      { text: gt`Close`, style: "cancel" },
      ...(traceId === null
        ? []
        : [
            {
              text: gt`Copy trace ID`,
              onPress: () => copyTextWithHaptic(traceId, { target: "connection-trace-id" }),
            },
          ]),
    ]);

  const canReadLinks = useEnvironmentScope(environmentId, AuthAccessReadScope);
  const offersLinks = canReadLinks && offersLinkedEnvironments(serverConfig);
  const { offer } = update;
  const pressOffer = () => {
    if (offer === null) return;
    const { targetVersion, problem } = offer;
    if (offer.kind === "install" && targetVersion !== null) {
      if (problem === null) install(targetVersion);
      else showReason(gt`Not updated`, problem, () => install(targetVersion));
    } else if (problem !== null) showReason(offer.title, problem, check);
    else check?.();
  };
  function requestServerUpdate() {
    const targetVersion = checkedRelease?.targetVersion;
    if (disabled || !targetVersion || !capabilities || !supportsEnvironmentUpdate(capabilities))
      return;
    Dialog.alert(
      environment
        ? gt`Update ${{ environment: environment.environmentLabel }}?`
        : gt`Update environment?`,
      capabilities.serverSelfUpdate === "desktop-managed"
        ? gt`Install ${{ product: "Supaterm" }} ${{ version: targetVersion }}. The desktop app will close and relaunch. Running threads may be interrupted.`
        : gt`Install ${{ product: "Supaterm" }} ${{ version: targetVersion }}. The server will restart and reconnect. Running threads may be interrupted.`,
      [
        {
          text: gt`Cancel`,
          style: "cancel",
        },
        {
          text: gt({ context: "verb, install an update" })`Update`,
          onPress: () =>
            void run("server", async () => {
              if (
                AsyncResult.isFailure(
                  appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId)),
                ) ||
                !canMaintainEnvironment(
                  appAtomRegistry.get(environmentSession.sessionStateValueAtom(environmentId)),
                  connected,
                )
              )
                return;
              const result = await updateServer({
                environmentId,
                input: { targetVersion },
              });
              if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
              setNotice(
                result.value.upToDate
                  ? gt`Already up to date on ${{ version: result.value.targetVersion }}.`
                  : gt`Updated to ${{ version: result.value.targetVersion }}.`,
              );
            }),
        },
      ],
    );
  }
  function requestProviderUpdate(provider: ServerProvider) {
    const instanceId = provider.instanceId;
    if (
      providerUpdateBlocked ||
      pendingRef.current ||
      updatingProvidersRef.current.has(instanceId) ||
      !readEnvironmentScope(environmentId, AuthProvidersManageScope) ||
      !canUpdateEnvironmentProvider(provider)
    )
      return;
    updatingProvidersRef.current.add(instanceId);
    setUpdatingProviders((previous) => new Set(previous).add(instanceId));
    setError(null);
    setNotice(null);
    void settlePromise(async () => {
      const result = await updateProvider({
        environmentId,
        input: { provider: provider.driver, instanceId },
      });
      if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
    }).then((result) => {
      updatingProvidersRef.current.delete(instanceId);
      setUpdatingProviders((previous) => {
        const next = new Set(previous);
        next.delete(instanceId);
        return next;
      });
      reportFailure(result);
    });
  }
  return (
    <SettingsScreen
      title=""
      {...(!renaming
        ? {
            menus: [
              { title: gt`Environment actions`, icon: "ellipsis" as const, items: menuItems },
            ],
          }
        : {
            onClose: () => {
              Keyboard.dismiss();
              appAtomRegistry.set(environmentDraftAtom(environmentId, "name"), null);
            },
            closeAccessibilityLabel: gt`Cancel`,
            confirm: { label: gt`Save`, loading: saving, onPress: () => void saveName() },
          })}
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
      >
        {!environment ? (
          <SettingsNote>
            <T>This environment is no longer saved on this device.</T>
          </SettingsNote>
        ) : (
          <>
            <EnvironmentConnectionSection
              environment={environment}
              onReconnect={connections.onReconnectEnvironment}
              onSetEnabled={connections.onSetEnvironmentEnabled}
              onSetPinned={connections.onSetEnvironmentPinned}
              onUpdate={connections.onUpdateEnvironment}
            />
            <EnvironmentRoutesSection
              environmentId={environmentId}
              connected={connected}
              onAddRoute={() =>
                navigation.navigate("SettingsEnvironmentNew", { routeFor: environmentId })
              }
            />
            <SettingsSection>
              <ListRow
                icon="person.2"
                label={gt`Sharing & access`}
                description={gt`Pairing links and the clients that can connect.`}
                onPress={() => navigation.navigate("SettingsAccess", { environmentId })}
              />
            </SettingsSection>
            {connected ? <SharedThreadsSection environmentId={environmentId} /> : null}
            {outdated ? (
              <OutdatedServerUpdateSection
                environmentId={environmentId}
                onOpen={() => navigation.navigate("SettingsLinkedEnvironments", { environmentId })}
                updatesDenial={updatesDenial}
              />
            ) : !connected ? (
              <SettingsNote>
                <T>Connect this environment to manage it.</T>
              </SettingsNote>
            ) : !allowed ? (
              <SettingsNote>
                {AsyncResult.isFailure(sessionResult) || session === null || !session.authenticated
                  ? sessionPermissionsUnavailableMessage(
                      {
                        connected,
                        failed: AsyncResult.isFailure(sessionResult),
                        rejected:
                          !AsyncResult.isFailure(sessionResult) && session?.authenticated === false,
                      },
                      messages,
                    )
                  : gt`This connection does not have permission to manage the environment.`}
              </SettingsNote>
            ) : null}
            {parsedError ? (
              <Text selectable className="px-2 text-sm text-danger-foreground">
                {parsedError.text}
                {parsedError.moreInfoUrl ? (
                  <>
                    {" "}
                    <Text
                      accessibilityRole="link"
                      className="underline"
                      onPress={() => void tryOpenExternalUrl(parsedError.moreInfoUrl!)}
                    >
                      {gt`More info`}
                    </Text>
                  </>
                ) : null}
              </Text>
            ) : null}
            {notice ? <SettingsNote>{notice}</SettingsNote> : null}
            {config && !outdated ? (
              <>
                <SettingsSection title="Supaterm" separated separatorInset="text">
                  <View accessible>
                    <ListRowLayout
                      icon="info.circle"
                      label={<T>Version</T>}
                      detail={
                        connected || !version ? version : gt`Last known host version ${{ version }}`
                      }
                      meta={
                        versionNotes ? (
                          <>
                            {managedPolicy ? (
                              <Text textRole="footnote" className="text-foreground-muted">
                                <T>
                                  Managed by <Var>{managedPolicy.organization}</Var>
                                </T>
                              </Text>
                            ) : null}
                            {updatesDenial ? (
                              <Text textRole="footnote" className="text-foreground-muted">
                                {updatesDenial}
                              </Text>
                            ) : null}
                            {running ? (
                              <Text textRole="footnote" className="text-foreground-muted">
                                {updateState.stage === "resuming"
                                  ? gt`Restarting and reconnecting…`
                                  : updateState.stage === "starting"
                                    ? gt`Starting update…`
                                    : gt`Downloading update…`}
                              </Text>
                            ) : updateFailure ? (
                              <Text
                                textRole="footnote"
                                selectable
                                className="text-danger-foreground"
                              >
                                {updateFailure.text}
                              </Text>
                            ) : null}
                            {checkedRelease && !updatesDenial ? (
                              <Text textRole="footnote" className="text-foreground-muted">
                                {checkedRelease.targetVersion
                                  ? gt`Version ${{ version: checkedRelease.targetVersion }} is available.`
                                  : gt`You are up to date.`}
                              </Text>
                            ) : null}
                            {checkedRelease?.targetVersion &&
                            !updatesDenial &&
                            !supportsEnvironmentUpdate(config.environment.capabilities) ? (
                              <Text textRole="footnote" className="text-foreground-muted">
                                {capabilities?.serverSelfUpdate === "desktop-managed"
                                  ? gt`Update the desktop app on this machine.`
                                  : gt`Update and restart ${{ product: "Supaterm" }} on this machine.`}
                              </Text>
                            ) : null}
                          </>
                        ) : undefined
                      }
                    />
                  </View>
                  {updateFailure?.moreInfoUrl ? (
                    <SettingsActionRow
                      icon="safari"
                      label={gt`More info`}
                      onPress={() => void tryOpenExternalUrl(updateFailure.moreInfoUrl!)}
                    />
                  ) : null}
                  {supportUrl ? (
                    <SettingsActionRow
                      icon="questionmark.bubble"
                      label={gt`Get help from ${{ organization: managedPolicy.organization }}`}
                      onPress={() => void tryOpenExternalUrl(supportUrl)}
                    />
                  ) : null}
                  {updatesDenial ? null : (
                    <SettingsActionRow
                      icon="arrow.clockwise"
                      label={gt`Check for updates`}
                      disabled={disabled}
                      loading={pending === "check"}
                      onPress={() => {
                        if (disabled) return;
                        const fromVersion = config.environment.serverVersion;
                        void run("check", async () => {
                          const exit = await checkRelease(async () => fromVersion);
                          // `run` owns the error message, so a failed lookup rethrows to it.
                          if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
                        });
                      }}
                    />
                  )}
                  {checkedRelease?.targetVersion &&
                  !updatesDenial &&
                  refusal === null &&
                  supportsEnvironmentUpdate(config.environment.capabilities) ? (
                    <SettingsActionRow
                      icon="arrow.up.circle"
                      label={gt`Update to ${{ version: checkedRelease.targetVersion }}`}
                      disabled={disabled}
                      loading={pending === "server" || running}
                      onPress={requestServerUpdate}
                    />
                  ) : null}
                </SettingsSection>
                <SettingsSection
                  title={gt`Providers`}
                  separated
                  separatorInset="text"
                  footer={
                    enabledProviders.length === 0 ? gt`No providers are turned on.` : undefined
                  }
                  trailing={
                    <RowAction
                      variant="plain"
                      label={gt({ context: "verb, checks the providers again" })`Refresh`}
                      accessibilityLabel={gt`Refresh providers`}
                      disabled={busy || !canRead}
                      loading={pending === "refresh"}
                      onPress={() => {
                        if (busy || !canRead) return;
                        void run("refresh", async () => {
                          if (!readEnvironmentScope(environmentId, AuthOrchestrationReadScope))
                            return;
                          const result = await refreshProviders({
                            environmentId,
                            input: { refreshModels: true, reloadSecrets: true },
                          });
                          if (AsyncResult.isFailure(result)) throw squashAtomCommandFailure(result);
                          setNotice(gt`Provider status refreshed.`);
                        });
                      }}
                    />
                  }
                >
                  {enabledProviders.map((provider) => {
                    const name = provider.displayName ?? provider.driver;
                    const installed = provider.installed
                      ? (provider.version ?? gt`Version unknown`)
                      : provider.driver !== "acpRegistry" && isProviderCheckPending(provider)
                        ? gt`Checking…`
                        : gt`Not installed`;
                    const updating = updatingProviders.has(provider.instanceId);
                    return (
                      <ListRowLayout
                        key={provider.instanceId}
                        leading={
                          <ProviderIcon
                            provider={provider.driver}
                            iconUrl={provider.iconUrl}
                            size={22}
                          />
                        }
                        label={name}
                        description={
                          provider.versionAdvisory?.status === "behind_latest" &&
                          provider.versionAdvisory.latestVersion &&
                          !providerUpdateCheckFailed(
                            provider.versionAdvisory,
                            provider.compatibilityAdvisory,
                          )
                            ? gt`${{ version: installed }} · Latest ${{ latest: provider.versionAdvisory.latestVersion }}`
                            : installed
                        }
                        meta={
                          <>
                            {providerUpdateCheckFailed(
                              provider.versionAdvisory,
                              provider.compatibilityAdvisory,
                            ) ? (
                              <Text
                                textRole="footnote"
                                className="text-foreground-muted"
                              >{gt`Could not check for updates`}</Text>
                            ) : null}
                            {provider.updateState && provider.updateState.status !== "idle" ? (
                              <Text
                                textRole="footnote"
                                selectable
                                className={
                                  provider.updateState.status === "failed"
                                    ? "text-danger-foreground"
                                    : "text-foreground-muted"
                                }
                              >
                                {provider.updateState.message ??
                                  {
                                    queued: gt`Update queued`,
                                    running: gt`Update running`,
                                    succeeded: gt`Update succeeded`,
                                    failed: gt`Update failed`,
                                    unchanged: gt`Update unchanged`,
                                  }[provider.updateState.status]}
                              </Text>
                            ) : null}
                            {provider.compatibilityAdvisory?.message ? (
                              <Text
                                textRole="footnote"
                                selectable
                                className="text-foreground-muted"
                              >
                                {provider.compatibilityAdvisory.message}
                              </Text>
                            ) : null}
                            {provider.unavailableReason || provider.message ? (
                              <Text
                                textRole="footnote"
                                selectable
                                className="text-foreground-muted"
                              >
                                {provider.unavailableReason ?? provider.message}
                              </Text>
                            ) : null}
                            {provider.versionAdvisory?.status === "behind_latest" &&
                            !provider.versionAdvisory.canUpdate ? (
                              <Text textRole="footnote" className="text-foreground-muted">
                                <T>Update this provider on the environment's machine.</T>
                              </Text>
                            ) : null}
                          </>
                        }
                        accessory={
                          canUpdateEnvironmentProvider(provider) ? (
                            <RowAction
                              label={gt({ context: "verb, install an update" })`Update`}
                              accessibilityLabel={gt`Update ${{ provider: name }}`}
                              disabled={providerUpdateBlocked || updating || !canManageProviders}
                              loading={updating}
                              onPress={() => requestProviderUpdate(provider)}
                            />
                          ) : undefined
                        }
                      />
                    );
                  })}
                </SettingsSection>
              </>
            ) : null}
            <SettingsSection>
              <SettingsActionRow
                icon="trash"
                tone="danger"
                label={gt`Remove environment`}
                onPress={() => connections.onRemoveEnvironmentPress(environmentId)}
              />
            </SettingsSection>
          </>
        )}
      </ScreenScrollView>
      <EnvironmentIconPicker
        environmentId={environmentId}
        selected={resolveEnvironmentMachineKind(serverConfig)}
        allowed={access.canChangeIcon}
        onPick={pickIcon}
        pageRef={pageRef}
      />
    </SettingsScreen>
  );
}

function LinkedEnvironmentsRow(props: {
  readonly environmentId: EnvironmentId;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { environmentId } = props;
  // The names, since a full list makes the environment ask every linked machine whether it answers.
  const { data } = useEnvironmentQuery(peerLinkEnvironment.names({ environmentId, input: {} }));
  const count = data?.links.length;
  return (
    <ListRow
      icon="link"
      label={gt`Linked environments`}
      oneLine
      // Expired links have no name here, so without any name there can still be links to renew.
      detail={count === undefined || count === 0 ? "" : String(count)}
      onPress={props.onOpen}
    />
  );
}

function VersionRow(props: {
  readonly version: string;
  readonly note: EnvironmentNote | null;
  readonly onCheck: (() => void) | undefined;
}) {
  const gt = useGT();
  const { note, onCheck, version } = props;
  if (note === null) {
    return <ListRowLayout icon="cube" label="Supaterm" detail={version} oneLine />;
  }
  const { link } = note;
  return (
    <ListRow
      icon="cube"
      label="Supaterm"
      detail={version}
      oneLine
      onPress={() =>
        Dialog.alert(note.title, note.text, [
          { text: gt`Close`, style: "cancel" },
          ...(link === undefined
            ? []
            : [{ text: link.title, onPress: () => void tryOpenExternalUrl(link.url) }]),
          ...(onCheck === undefined ? [] : [{ text: gt`Check again`, onPress: onCheck }]),
        ])
      }
    />
  );
}
