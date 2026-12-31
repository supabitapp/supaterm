import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  connectionErrorText,
  environmentMcpUrl,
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
import { supportsPeerLinks } from "@supaterm/client-runtime/link-request";
import { firstSentence } from "@supaterm/client-runtime/provider-page-text";
import { AuthAccessReadScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useRef, useState } from "react";
import { Keyboard, type ViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { appAtomRegistry } from "../../state/atom-registry";
import { useOfferedLinks } from "../../state/peerLinks";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { useConnectionDiagnosis } from "../connection/ConnectionDiagnosisDetails";
import { SessionPermissions } from "./access/SessionPermissions";
import { useReasonAlert } from "./components/ProblemRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  useEnvironmentAccess,
  useEnvironmentActions,
  useSaveEnvironmentIdentity,
} from "./environmentActions";
import { EnvironmentHeader } from "./EnvironmentHeader";
import { EnvironmentIconPicker } from "./EnvironmentIconPicker";
import { EnvironmentRoutesSection } from "./EnvironmentRoutesSection";
import { useEnvironmentUpdate } from "./useEnvironmentUpdate";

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
  const showReason = useReasonAlert();
  const { run: runAction, connections } = useEnvironmentActions();
  const saveIdentity = useSaveEnvironmentIdentity();
  const { entry, connection, serverConfig } = presentation;
  const { environmentId, label } = entry.target;
  const outdated = entry.serverUpdateRequired === true;
  const access = useEnvironmentAccess(environmentId, presentation);
  const { connected } = access;
  const { state, diagnosis } = useConnectionDiagnosis(environmentId, presentation);
  const mcpUrl = environmentMcpUrl({ entry, connectedTarget: access.route?.target });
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
  if (draggedRoute !== null && !dragging) setDraggedRoute(null);
  const saveName = async () => {
    const draft = environmentDraftAtom(environmentId, "name");
    const name = appAtomRegistry.get(draft);
    if (name === null || saving) return;
    Keyboard.dismiss();
    const next = environmentNameToSave(name, label);
    if (next === null) {
      appAtomRegistry.set(draft, null);
      return;
    }
    appAtomRegistry.set(savingNameAtom(environmentId), true);
    const saved = await saveIdentity(
      environmentId,
      { environmentName: next },
      gt`Could not rename ${{ environment: label }}`,
    );
    appAtomRegistry.set(savingNameAtom(environmentId), false);
    if (saved && appAtomRegistry.get(draft) === name) appAtomRegistry.set(draft, null);
  };
  const pickIcon = (kind: EnvironmentMachineKind) => {
    const detected = serverConfig?.environment.platform.machine ?? "server";
    void saveIdentity(
      environmentId,
      { environmentIcon: kind === detected ? null : kind },
      gt`Could not change the icon`,
    );
  };

  const menuItems = environmentPageActions({
    enabled: access.actions.enabled,
    hasMcpUrl: mcpUrl !== null,
    hasDiagnostics: diagnosis !== null,
  }).map((action) => ({
    id: action,
    title: m(ENVIRONMENT_ACTIONS[action].title),
    icon: ENVIRONMENT_ACTIONS[action].icon,
    destructive: action === "remove",
    onPress: () =>
      runAction(action, environmentId, {
        mcpUrl,
        diagnosis,
        label,
        onRemoved: () => {
          if (navigation.isFocused()) navigation.goBack();
        },
      }),
  }));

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
  const offersLinks = canReadLinks && supportsPeerLinks(serverConfig);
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

  const error = connection.isError ? connectionErrorText(connection, m) : null;
  const openDiagnostics = () =>
    navigation.navigate("SettingsEnvironmentDiagnosis", { environmentId });
  const unsupported = connection.phase === "unsupported" && !outdated;
  const freeze =
    connected && process.env.EXPO_PUBLIC_SHOWCASE !== "1"
      ? hostFreezeNotice(label, serverConfig?.lastEventLoopStall, m)
      : null;
  const problemRows: ReactNode[] = [];
  if (freeze !== null) {
    problemRows.push(
      <ListRow
        key="freeze"
        icon="exclamationmark.triangle"
        label={freeze.title}
        description={firstSentence(freeze.description)}
        descriptionTone="warning"
        oneLine
        onPress={() => showDetails(freeze.title, freeze.description, null)}
      />,
    );
  }
  if (diagnosis?.isError && !outdated) {
    problemRows.push(
      <ListRow
        key="diagnosis"
        icon="exclamationmark.triangle"
        label={gt`What went wrong`}
        description={diagnosis.headline}
        descriptionLines={2}
        onPress={openDiagnostics}
      />,
    );
  } else if (error !== null && entry.enabled && !connected && !outdated) {
    const title = unsupported ? gt`Client not supported` : gt`What went wrong`;
    problemRows.push(
      <ListRow
        key="error"
        icon="exclamationmark.triangle"
        label={title}
        description={firstSentence(error)}
        oneLine
        onPress={() => showDetails(title, error, connection.traceId)}
      />,
    );
  }
  if (entry.enabled && !connected && !unsupported && !outdated && problemRows.length > 0) {
    problemRows.push(
      <ListActionRow
        key="retry"
        icon="arrow.clockwise"
        label={gt`Try now`}
        onPress={() => connections.onReconnectEnvironment(environmentId)}
      />,
    );
  }

  return (
    <SettingsScreen
      title={gt`Environment`}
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
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        scrollEnabled={!dragging}
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <EnvironmentHeader
          presentation={presentation}
          access={access}
          retryAt={state.retryAt}
          saving={saving}
          onSubmitName={() => void saveName()}
          pageRef={pageRef}
        />
        {outdated && offer === null && update.note !== null ? (
          <SettingsSection>
            <VersionRow version={gt`Update required`} note={update.note} onCheck={check} />
          </SettingsSection>
        ) : null}
        {offer === null ? null : (
          <SettingsSection footer={offer.footer ?? undefined}>
            <ListActionRow
              icon="arrow.up.circle"
              label={offer.title}
              description={offer.line ?? undefined}
              oneLine
              loading={offer.kind === "running"}
              onPress={pressOffer}
            />
          </SettingsSection>
        )}
        {problemRows.length === 0 ? null : (
          <SettingsSection separated>{problemRows}</SettingsSection>
        )}
        <EnvironmentRoutesSection
          presentation={presentation}
          active={access.route}
          onDragging={setDraggedRoute}
          onOpen={(routeId) =>
            navigation.navigate("SettingsEnvironmentRoute", { environmentId, routeId })
          }
          onAdd={() => navigation.navigate("SettingsEnvironmentNew", { routeFor: environmentId })}
        />
        <SettingsSection separated separatorInset="text">
          {diagnosis && !diagnosis.isError && !outdated ? (
            <ListRow icon="stethoscope" label={gt`Diagnostics`} onPress={openDiagnostics} />
          ) : null}
          {connected && offersLinks ? (
            <LinkedEnvironmentsRow
              environmentId={environmentId}
              onOpen={() => navigation.navigate("SettingsLinkedEnvironments", { environmentId })}
            />
          ) : null}
          <ListRow
            icon="person.2"
            label={gt`Sharing & access`}
            onPress={() => navigation.navigate("SettingsAccess", { environmentId })}
          />
          <SessionPermissions environmentId={environmentId} />
        </SettingsSection>
        <SettingsSection
          separated
          separatorInset="text"
          footer={
            entry.enabled
              ? undefined
              : gt`Its threads are hidden on this device. Nothing changes on the machine.`
          }
        >
          <SettingsSwitchRow
            icon="power"
            label={gt`Use on this device`}
            value={access.actions.enabled}
            disabled={!access.actions.canSwitch}
            onValueChange={(enabled) =>
              void connections.onSetEnvironmentEnabled(environmentId, enabled)
            }
          />
          <SettingsSwitchRow
            icon="pin"
            label={gt`Pin to top`}
            value={entry.pinned === true}
            onValueChange={(pinned) =>
              void connections.onSetEnvironmentPinned(environmentId, pinned)
            }
          />
        </SettingsSection>
        {connected && update.version !== null ? (
          <SettingsSection>
            <VersionRow version={update.version} note={update.note} onCheck={check} />
          </SettingsSection>
        ) : null}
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
  const { linkRows } = useOfferedLinks(environmentId);
  const count = linkRows?.length;
  return (
    <ListRow
      icon="link"
      label={gt`Linked environments`}
      oneLine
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
  if (note === null && onCheck === undefined) {
    return <ListRowLayout icon="cube" label="Supaterm" detail={version} oneLine />;
  }
  const link = note?.link;
  return (
    <ListRow
      icon="cube"
      label="Supaterm"
      detail={version}
      oneLine
      onPress={() =>
        Dialog.alert(note?.title ?? "Supaterm", note?.text || version, [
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
