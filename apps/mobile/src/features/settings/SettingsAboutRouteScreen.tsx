import { appCommitUrl, COMMIT_TAP_COUNT } from "@supaterm/client-runtime/app-commit";
import { storeReviewUrl } from "@supaterm/client-runtime/app-store";
import * as Dialog from "../../components/ui/Dialog";
import { useAtomValue } from "@effect/atom-react";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { availableScratchWorkspaceRoot } from "@supaterm/client-runtime/operations/projects";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { settlePromise } from "@supaterm/client-runtime/state/runtime";
import { commit } from "@supaterm/mobile-build-info";
import { useRef, useState } from "react";
import { Pressable } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useDeadlinePassed } from "../../lib/clock";
import { openStorePage, storePlatform, storeUpdateAtom } from "../app-store/storeUpdate";
import {
  type AppUpdateCheckState,
  registerHiddenUpdateTap,
  runAppUpdateCheck,
} from "../updates/app-updates";
import { SettingsRow } from "./components/SettingsRow";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import type { SettingsTarget } from "./settings-environment-filter";
import { useStartTriage } from "../triage/useStartTriage";
import { Menu } from "../../components/ui/Menu";
import { useProjects } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { T, useGT } from "gt-react-native";

export function SettingsAboutRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();

  return (
    <SettingsScreen title={gt`About`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <AppSettingsSection />
        <SettingsSection>
          <SettingsRow
            icon="doc.on.doc"
            label={gt`Open source licenses`}
            target="SettingsOpenSourceLicenses"
          />
          <ListRowSeparator hasLeading />
          <SettingsRow icon="doc.text" label={gt`Legal`} fullScreenTarget="SettingsLegal" />
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}

function AppSettingsSection() {
  const gt = useGT();
  const [checkState, setCheckState] = useState<{
    readonly state: AppUpdateCheckState;
    // "Up to date" is a confirmation that fades back to idle.
    readonly settledUntil: number | null;
  }>({ state: "idle", settledUntil: null });
  const confirmationExpired = useDeadlinePassed(checkState.settledUntil);
  const updateState =
    checkState.state === "current" && confirmationExpired ? "idle" : checkState.state;
  const storeUpdate = useAtomValue(storeUpdateAtom);
  const updateInFlight = useRef(false);
  const hiddenUpdateTapCount = useRef(0);
  const [commitShown, setCommitShown] = useState(false);

  const version = Constants.expoConfig?.version ?? "0.0.0";
  // Match app.config.ts's production fallback to avoid mislabeling builds as development.
  const variant = (Constants.expoConfig?.extra?.appVariant as string | undefined) ?? "production";
  const variantLabel = variant === "production" ? "" : capitalize(variant);
  // EAS assigns build numbers remotely; only the installed binary knows its own.
  const build = Application.nativeBuildVersion;
  const versionWithBuild = build ? `${version} (${build})` : version;
  const versionLabel = variantLabel ? `${versionWithBuild} · ${variantLabel}` : versionWithBuild;
  const busy =
    updateState === "checking" || updateState === "downloading" || updateState === "restarting";

  async function checkForUpdate() {
    // disabled updates next render; the ref blocks same-frame double taps.
    if (updateInFlight.current) return;
    updateInFlight.current = true;

    await settlePromise(() =>
      runAppUpdateCheck({
        applyMode: "immediate",
        onFailure: (message) => Dialog.alert(gt`Update failed`, message),
        onStateChange: (state) =>
          setCheckState({
            state,
            settledUntil: state === "current" ? Date.now() + 3000 : null,
          }),
      }),
    );
    updateInFlight.current = false;
  }

  function handleVersionPress() {
    if (updateInFlight.current) return;
    const tap = registerHiddenUpdateTap(hiddenUpdateTapCount.current);
    hiddenUpdateTapCount.current = tap.nextCount;
    if (tap.nextCount === COMMIT_TAP_COUNT) setCommitShown(true);
    if (tap.shouldCheck) {
      void checkForUpdate();
    }
  }

  const statusLabel =
    updateState === "checking"
      ? gt`Checking…`
      : updateState === "downloading"
        ? gt`Downloading…`
        : updateState === "ready"
          ? gt`Update ready`
          : updateState === "restarting"
            ? gt`Restarting…`
            : updateState === "current" && storeUpdate === null
              ? gt`Up to date`
              : null;

  const versionRow = (
    <ListRowLayout
      icon="info.circle"
      label={<T>Version</T>}
      description={variantLabel}
      detail={versionWithBuild}
      meta={
        statusLabel ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {statusLabel}
          </Text>
        ) : null
      }
    />
  );

  return (
    <SettingsSection title={gt({ context: "settings section about this mobile app" })`App`}>
      <Pressable
        accessibilityLabel={gt`Version ${{ version: versionLabel }}`}
        accessibilityRole="text"
        disabled={busy}
        onPress={handleVersionPress}
      >
        {versionRow}
      </Pressable>
      {commitShown && commit ? (
        <>
          <ListRowSeparator hasLeading />
          <SettingsRow
            icon="git.commit"
            label={gt({ context: "a git commit" })`Commit`}
            value={commit}
            onPress={() => void tryOpenExternalUrl(appCommitUrl(commit))}
          />
        </>
      ) : null}
      {storeUpdate === null ? null : (
        <>
          <ListRowSeparator hasLeading />
          <SettingsActionRow
            icon="arrow.up.circle"
            label={
              storeUpdate.version === null
                ? gt`Update available`
                : gt`Update to ${{ version: storeUpdate.version }}`
            }
            onPress={openStorePage}
          />
        </>
      )}
      <ListRowSeparator hasLeading />
      <SettingsActionRow
        icon="star"
        label={gt`Rate Supaterm`}
        onPress={() => void tryOpenExternalUrl(storeReviewUrl(storePlatform))}
      />
      <ListRowSeparator hasLeading />
      <FeedbackSettingsAction />
      <SettingsRow icon="internaldrive" label={gt`Client Storage`} target="SettingsClientStorage" />
      <ListRowSeparator hasLeading />
      <SettingsRow icon="stethoscope" label={gt`Diagnostics`} target="SettingsDiagnostics" />
    </SettingsSection>
  );
}

// Keyed by the JSON list of candidate environments, so each list keeps one atom across renders.
const triagePermittedEnvironmentsAtom = Atom.family((environmentIdsJson: string) =>
  Atom.make((get) => {
    const environmentIds: ReadonlyArray<EnvironmentId> = JSON.parse(environmentIdsJson);
    return new Set(
      environmentIds.filter((id) => get(serverEnvironment.prepareTriage.permissionAtom(id))),
    );
  }),
);

function FeedbackSettingsAction() {
  const gt = useGT();
  const projects = useProjects();
  const { environments } = useEnvironments();
  const { startTriage, isPending } = useStartTriage();
  const capableTargets = environments.filter(
    (target): target is SettingsTarget =>
      target.serverConfig?.environment.capabilities.triage === true &&
      target.serverConfig.scratchWorkspaceRoot !== undefined,
  );
  const reachableTargets = capableTargets.filter(
    (target) =>
      availableScratchWorkspaceRoot({
        environmentId: target.environmentId,
        connectionPhase: target.connection.phase,
        serverConfig: target.serverConfig,
        projects,
      }) !== null,
  );
  const permitted = useAtomValue(
    triagePermittedEnvironmentsAtom(
      JSON.stringify(reachableTargets.map((target) => target.environmentId)),
    ),
  );
  const eligibleTargets = reachableTargets.filter((target) => permitted.has(target.environmentId));
  const sendTo = (target: (typeof eligibleTargets)[number]) =>
    void startTriage(target.environmentId);
  if (capableTargets.length === 0 && !isPending) return null;
  const row = (
    <SettingsActionRow
      icon="text.bubble"
      label={gt`Send feedback`}
      loading={isPending}
      disabled={eligibleTargets.length === 0 || isPending}
      pointerEvents={eligibleTargets.length > 1 ? "none" : "auto"}
      onPress={() => {
        if (eligibleTargets[0]) sendTo(eligibleTargets[0]);
      }}
    />
  );
  return (
    <>
      {eligibleTargets.length < 2 ? (
        row
      ) : (
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Send feedback`}
          title={gt`Choose an environment`}
          actions={eligibleTargets.map((target) => ({
            id: target.environmentId,
            title: target.label,
            attributes: { disabled: isPending },
          }))}
          onPressAction={({ nativeEvent }) => {
            const target = eligibleTargets.find(
              (entry) => entry.environmentId === nativeEvent.event,
            );
            if (target) sendTo(target);
          }}
        >
          {row}
        </Menu>
      )}
      <ListRowSeparator hasLeading />
    </>
  );
}

function capitalize(value: string): string {
  return value.length > 0 ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}
