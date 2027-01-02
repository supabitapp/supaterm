import { useAtomValue } from "@effect/atom-react";
import { CommonActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { toServerClock } from "@supaterm/client-runtime/clock";
import {
  type AccessClientSession,
  type AccessPairingLink,
  accessEnvironmentChoices,
  accessScopeCountLabel,
  canRevokeOtherClients,
  clientSessionDetails,
  clientSessionDeviceType,
  clientSessionName,
  clientSessionStatus,
  listedPairingLinks,
  pairingLinkStateLabel,
  previewTunnelTarget,
  resolveAccessEnvironmentId,
  revokeClientConsequence,
  revokedOtherClientsMessage,
  revokeOtherClientsConsequence,
  togglePairingLinkExpanded,
} from "@supaterm/client-runtime/environment-access";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { AuthAccessWriteScope, AuthSettingsWriteScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { isManagedSettingPath } from "@supaterm/contracts/managedPolicy";
import { T, useGT, useMessages } from "gt-react-native";
import { Fragment, useEffectEvent, useLayoutEffect, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowSeparator } from "../../../components/ui/ListSection";
import { ScreenScrollView } from "../../../components/ui/ScreenScrollView";
import { authEnvironment } from "../../../state/auth";
import { environmentPresentations, useEnvironmentPresentation } from "../../../state/presentation";
import { serverEnvironment } from "../../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useVisibleSecondClock } from "../../threads/use-visible-second-clock";
import { ScopedSettingSwitch } from "../components/ScopedSettingSwitch";
import { useSettingsEnvironmentMenu } from "../components/SettingsEnvironmentFilterHeader";
import { useSettingsEnvironmentFilter } from "../settings-environment-filter";
import { SettingsScreen } from "../components/SettingsScreen";
import { SettingsSelectRow } from "../components/SettingsSelectRow";
import { SettingsNote } from "../components/SettingsNote";
import { SettingsSection } from "../components/SettingsSection";
import { SettingsSwitchRow } from "../components/SettingsSwitchRow";
import { AccessRow } from "./AccessRow";
import { SessionPermissions } from "./SessionPermissions";
import { useEnvironmentAccess } from "./useEnvironmentAccess";
import { SharedThreadsSection } from "../SharedThreadsSection";
import { useEnvironmentSettingSave } from "../useSettingsWriter";

const CLIENT_ICONS: Record<ReturnType<typeof clientSessionDeviceType>, AppSymbolName> = {
  desktop: "desktopcomputer",
  mobile: "iphone",
  tablet: "iphone",
  bot: "terminal",
  unknown: "globe",
};

const formatTimestamp = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Settings → Sharing & access: who can reach an environment, and pairing links for more. */
export function SettingsAccessRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId?: EnvironmentId } | undefined>) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const m = useMessages();
  const navigation = useNavigation();
  const menu = useSettingsEnvironmentMenu({ projects: false });
  const { availableTargets, selectedIds, selectedTargets, selectOnly } =
    useSettingsEnvironmentFilter();
  const requested = route.params?.environmentId;
  const applyScope = useEffectEvent((environmentId: EnvironmentId) => {
    selectOnly(environmentId);
    navigation.dispatch(CommonActions.setParams({ environmentId: undefined }));
  });
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- A link from an environment sets the shared filter once, even if the screen remounts.
  useLayoutEffect(() => {
    if (requested !== undefined) applyScope(requested);
  }, [requested]);
  const [picked, setPicked] = useState<EnvironmentId | null>(null);
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const choices = accessEnvironmentChoices(presentations).filter(
    ({ environmentId }) => selectedIds === null || selectedIds.has(environmentId),
  );
  const picking = requested === undefined && choices.length > 1;
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const environmentId =
    requested ??
    resolveAccessEnvironmentId({
      primaryEnvironmentId: null,
      environments: choices,
      selected: picked,
    });
  const preview = previewTunnelTarget(
    selectedTargets.find(
      (target) => target.entry.enabled && target.environmentId === environmentId,
    ),
    useEnvironmentScope(environmentId, AuthAccessWriteScope),
    m,
  );
  return (
    <SettingsScreen
      title={gt`Sharing & access`}
      menus={[menu]}
      subtitle={
        selectedTargets.length === 1 && availableTargets.length > 1
          ? selectedTargets[0]!.label
          : undefined
      }
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {picking ? (
          <SettingsSection>
            <SettingsSelectRow
              label={gt`Environment`}
              value={choices.find((choice) => choice.environmentId === environmentId)?.label ?? ""}
              actions={choices.map((choice) => ({
                id: choice.environmentId,
                title: choice.label,
                ...(choice.connected ? {} : { subtitle: gt`Offline` }),
                state: choice.environmentId === environmentId ? "on" : "off",
              }))}
              onSelect={(id) => {
                const choice = choices.find((entry) => entry.environmentId === id);
                if (choice) setPicked(choice.environmentId);
              }}
            />
          </SettingsSection>
        ) : null}
        {preview ? (
          <SettingsSection>
            <ScopedSettingSwitch
              key={environmentId}
              label={gt`Preview tunnel`}
              description={gt`Open local servers elsewhere`}
              targets={[preview]}
              write={({ environmentId }, on) =>
                updateSettings({ environmentId, input: { patch: { enablePreviewTunnel: on } } })
              }
            />
          </SettingsSection>
        ) : null}
        {environmentId === null ? (
          <SettingsNote>
            {availableTargets.length > 0
              ? gt`Use the filter above to select a connected environment.`
              : gt`Connect an environment to view its settings and access.`}
          </SettingsNote>
        ) : (
          <EnvironmentAccess
            key={environmentId}
            environmentId={environmentId}
            labelled={!picking}
          />
        )}
        <SharedThreadsSection
          environments={requested === undefined ? choices : [{ environmentId: requested }]}
        />
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function EnvironmentAccess({
  environmentId,
  labelled,
}: {
  readonly environmentId: EnvironmentId;
  readonly labelled: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const access = useEnvironmentAccess(environmentId);
  const revokePairingLink = useAtomCommand(authEnvironment.revokePairingLink, {
    reportFailure: false,
  });
  const revokeClient = useAtomCommand(authEnvironment.revokeClient, { reportFailure: false });
  const revokeOtherClients = useAtomCommand(authEnvironment.revokeOtherClients, {
    reportFailure: false,
  });
  const [revoking, setRevoking] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (access.presentation === null) {
    return (
      <SettingsNote>
        <T>This environment is no longer saved on this device.</T>
      </SettingsNote>
    );
  }

  const { lists } = access;
  const fleetSessions = new Set(
    access.snapshot?.clientSessions.flatMap(({ sessionId, fleetEnrollmentId }) =>
      fleetEnrollmentId === undefined ? [] : [sessionId],
    ),
  );
  const revoke = async <A,>(
    id: string,
    failureTitle: string,
    run: () => Promise<AtomCommandResult<A, unknown>>,
    onDone?: (value: A) => void,
  ) => {
    if (revoking !== null || !readEnvironmentScope(environmentId, AuthAccessWriteScope)) return;
    setRevoking(id);
    setNotice(null);
    const result = await run();
    setRevoking(null);
    if (result._tag === "Success") onDone?.(result.value);
    else if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(
        failureTitle,
        errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
          gt`The action could not be completed. Try again.`,
      );
    }
  };
  const confirmRevokeLink = (link: AccessPairingLink) =>
    void Dialog.confirm({
      title: gt`Revoke ${{ name: link.label ?? gt`Pairing link` }}?`,
      message: gt`Nobody can pair with this link anymore.`,
      confirmText: gt`Revoke`,
      destructive: true,
      onConfirm: () =>
        void revoke(link.id, gt`Could not revoke pairing link`, () =>
          revokePairingLink({ environmentId, input: { id: link.id } }),
        ),
    });
  const confirmRevokeClient = (session: AccessClientSession) =>
    void Dialog.confirm({
      title: gt`Revoke ${{ name: clientSessionName(session) }}?`,
      message: fleetSessions.has(session.sessionId)
        ? gt`This ends its access to this computer only. To take it off every computer, use Settings → Environments → Fleet.`
        : revokeClientConsequence(messages),
      confirmText: gt`Revoke`,
      destructive: true,
      onConfirm: () =>
        void revoke(session.sessionId, gt`Could not revoke client access`, () =>
          revokeClient({ environmentId, input: { sessionId: session.sessionId } }),
        ),
    });
  const confirmRevokeOthers = () =>
    void Dialog.confirm({
      title: gt`Revoke all other clients?`,
      message: revokeOtherClientsConsequence(messages),
      confirmText: gt`Revoke others`,
      destructive: true,
      onConfirm: () =>
        void revoke(
          "others",
          gt`Could not revoke other clients`,
          () => revokeOtherClients({ environmentId, input: null }),
          (count) => setNotice(revokedOtherClientsMessage(count, messages)),
        ),
    });

  return (
    <>
      {labelled ? (
        <Text className="px-4 text-base font-supaterm-medium text-foreground">
          {access.presentation.entry.target.label}
        </Text>
      ) : null}
      {access.unavailable !== null ? (
        <SettingsNote>{access.unavailable}</SettingsNote>
      ) : (
        <>
          {access.error !== null ? (
            <SettingsNote tone="danger" selectable>
              {access.error}
            </SettingsNote>
          ) : null}
          {notice !== null ? <SettingsNote live>{notice}</SettingsNote> : null}
          <SettingsSection
            title={gt`Pairing links`}
            separated
            separatorInset="text"
            footer={
              access.pairingDenial ??
              (access.canWrite
                ? gt`A pairing link lets one more device connect to this environment.`
                : undefined)
            }
          >
            {access.canWrite ? (
              <ListRow
                icon="plus"
                label={gt`New pairing link`}
                disabled={access.pairingDenial !== undefined}
                onPress={() => navigation.navigate("SettingsPairingLink", { environmentId })}
              />
            ) : null}
            {access.canRead ? (
              lists === null ? (
                access.error === null ? (
                  <SectionNote>{gt`Loading…`}</SectionNote>
                ) : null
              ) : (
                <PairingLinkRows
                  environmentId={environmentId}
                  links={lists.pairingLinks}
                  canRevoke={access.canWrite}
                  revoking={revoking}
                  onRevoke={confirmRevokeLink}
                />
              )
            ) : null}
          </SettingsSection>
          <SettingsSection title={gt`Authorized clients`} separated separatorInset="text">
            {!access.canRead ? (
              <SectionNote>
                {gt`This connection can create access links but cannot view authorized clients.`}
              </SectionNote>
            ) : lists === null ? (
              access.error === null ? (
                <SectionNote>{gt`Loading…`}</SectionNote>
              ) : null
            ) : lists.clientSessions.length === 0 ? (
              <SectionNote>{gt`No authorized clients.`}</SectionNote>
            ) : (
              lists.clientSessions.map((clientSession) => (
                <AccessRow
                  key={clientSession.sessionId}
                  icon={CLIENT_ICONS[clientSessionDeviceType(clientSession)]}
                  label={clientSessionName(clientSession)}
                  badge={
                    clientSession.current
                      ? gt`This device`
                      : clientSession.connected
                        ? gt`Connected`
                        : undefined
                  }
                  description={[
                    ...(fleetSessions.has(clientSession.sessionId)
                      ? [gt({ context: "a group of the user's own computers" })`Fleet`]
                      : []),
                    ...clientSessionDetails(clientSession, messages),
                    accessScopeCountLabel(clientSession.scopes, messages),
                  ].join(" · ")}
                  status={clientSessionStatus(clientSession, formatTimestamp, messages)}
                  scopes={clientSession.scopes}
                  // The server refuses to revoke the clientSession that asks.
                  revoke={
                    clientSession.current || !access.canWrite
                      ? undefined
                      : {
                          busy: revoking === clientSession.sessionId,
                          disabled: revoking !== null,
                          onPress: () => confirmRevokeClient(clientSession),
                        }
                  }
                />
              ))
            )}
            {access.canWrite ? (
              <ListActionRow
                icon="xmark.circle"
                tone="danger"
                label={revoking === "others" ? gt`Revoking…` : gt`Revoke others`}
                loading={revoking === "others"}
                disabled={
                  revoking !== null || !canRevokeOtherClients(lists?.clientSessions ?? null)
                }
                onPress={confirmRevokeOthers}
              />
            ) : null}
          </SettingsSection>
        </>
      )}
      <ThreadLinksSection environmentId={environmentId} />
      <SettingsSection title={gt`Permissions`}>
        <SessionPermissions environmentId={environmentId} />
      </SettingsSection>
    </>
  );
}

/** Where the thread links this environment gives outside agents lead. */
function ThreadLinksSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { presentation } = useEnvironmentPresentation(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const saveSetting = useEnvironmentSettingSave("threadLinksOpenApp update");
  if (presentation?.entry.enabled !== true || presentation.connection.phase !== "connected") {
    return null;
  }
  const config = presentation.serverConfig;
  if (!config?.environment.capabilities.threadLinksSetting) return null;
  const { label } = presentation.entry.target;
  const managed = isManagedSettingPath(config.managedPolicy, "threadLinksOpenApp");
  const subtitle = gt`Links that outside agents get for threads go through app.supaterm.com, which opens Supaterm where it is installed. Turn off to use this environment's web address.`;
  const reason = gt`Managed by ${{ organization: config.managedPolicy?.organization }}.`;
  return (
    <SettingsSection>
      <SettingsSwitchRow
        label={gt`Open thread links in the app`}
        subtitle={managed ? reason : subtitle}
        value={config.settings.threadLinksOpenApp}
        disabled={managed || !canWrite}
        onValueChange={(value) =>
          void saveSetting(
            { environmentId, label, serverConfig: config },
            { threadLinksOpenApp: value },
          )
        }
      />
    </SettingsSection>
  );
}

/** Ticks on its own, so counting down does not redraw the clients. */
function PairingLinkRows(props: {
  readonly environmentId: EnvironmentId;
  readonly links: ReadonlyArray<AccessPairingLink>;
  readonly canRevoke: boolean;
  readonly revoking: string | null;
  readonly onRevoke: (link: AccessPairingLink) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [expanded, setExpanded] = useState<ReadonlyMap<string, AccessPairingLink>>(() => new Map());
  const nowMs = toServerClock(
    props.environmentId,
    useVisibleSecondClock(props.links.length > 0 || expanded.size > 0),
  );
  const links = listedPairingLinks(props.links, expanded, nowMs);
  if (links.length === 0) return <SectionNote>{gt`No pairing links.`}</SectionNote>;
  return links.map(({ link, ended }, index) => {
    const state = pairingLinkStateLabel({ link, ended }, nowMs, messages);
    return (
      <Fragment key={link.id}>
        {index > 0 ? <ListRowSeparator hasLeading /> : null}
        <AccessRow
          icon="link"
          label={link.label ?? gt`Pairing link`}
          description={[state, accessScopeCountLabel(link.scopes, messages)].join(" · ")}
          status={gt`Link created at ${{ time: formatTimestamp(link.createdAt) }}`}
          scopes={link.scopes}
          onOpenChange={(open) =>
            setExpanded((current) => togglePairingLinkExpanded(current, link, open))
          }
          ended={ended !== null && props.canRevoke ? state : undefined}
          revoke={
            props.canRevoke
              ? {
                  busy: props.revoking === link.id,
                  disabled: props.revoking !== null,
                  onPress: () => props.onRevoke(link),
                }
              : undefined
          }
        />
      </Fragment>
    );
  });
}

function SectionNote(props: { readonly children: string }) {
  return (
    <View className="px-4 py-4">
      <Text textRole="footnote" className="text-foreground-muted">
        {props.children}
      </Text>
    </View>
  );
}
