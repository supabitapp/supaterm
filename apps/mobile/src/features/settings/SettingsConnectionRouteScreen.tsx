import { useAtom, useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { environmentDraftAtom } from "@supaterm/client-runtime/environment-editing";
import {
  canRemoveRoute,
  type ConnectionRoute,
  canEditRouteAddress,
  connectionRouteAddress,
  connectionRouteId,
  connectionRouteLabelText,
  connectionRouteKind,
  usableRoutes,
  connectionRoutes,
  type EnvironmentPresentation,
  isLearned,
  routeHttpBaseUrl,
} from "@supaterm/client-runtime/connection";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { rowMoves } from "@supaterm/client-runtime/grouped-row-drag";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Keyboard } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { environmentCatalog } from "../../connection/catalog";
import {
  environmentConnectionDetailsAtom,
  environmentPresentations,
} from "../../state/presentation";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { useConnectionDiagnosis } from "../connection/ConnectionDiagnosisDetails";
import { showcaseEnvironmentDisplayUrl } from "../showcase/showcaseEnvironmentRows";
import { useReasonAlert } from "./components/ProblemRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { RouteRow } from "./EnvironmentRoutesSection";
import { useEnvironmentAccess } from "./environmentActions";

export function SettingsConnectionRouteScreen({
  route: { params },
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly routeId: string }>) {
  const { environmentId, routeId } = params;
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  const routes = presentation === null ? [] : connectionRoutes(presentation.entry);
  const route = routes.find(({ target }) => connectionRouteId(target) === routeId);
  if (presentation === null || route === undefined) {
    return (
      <SettingsScreen title="">
        <Text className="p-5 text-base text-foreground-muted">
          <T>This route is no longer saved on this device.</T>
        </Text>
      </SettingsScreen>
    );
  }
  return <Route presentation={presentation} routes={routes} route={route} />;
}

function Route(props: {
  readonly presentation: EnvironmentPresentation;
  readonly routes: ReadonlyArray<ConnectionRoute>;
  readonly route: ConnectionRoute;
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const showReason = useReasonAlert();
  const { onUpdateEnvironment } = useRemoteConnections();
  const reorder = useAtomCommand(environmentCatalog.reorderRoutes, "route reorder");
  const removeRoute = useAtomCommand(environmentCatalog.removeRoute, { reportFailure: false });
  const { presentation, routes, route } = props;
  const { environmentId } = presentation.entry.target;
  const routeId = connectionRouteId(route.target);
  const label = connectionRouteLabelText(route, m);
  const address = connectionRouteAddress(route);
  const editable = canEditRouteAddress(presentation.entry, routeId);
  const unused = !usableRoutes(presentation.entry).some(
    ({ target }) => connectionRouteId(target) === routeId,
  );
  const details = useAtomValue(environmentConnectionDetailsAtom(environmentId));
  const { state } = useConnectionDiagnosis(environmentId, presentation);
  const { route: active } = useEnvironmentAccess(environmentId, presentation);
  const activeRelay =
    connectionRouteKind(route) === "relay" &&
    active !== null &&
    connectionRouteId(active.target) === routeId;
  const showcase = process.env.EXPO_PUBLIC_SHOWCASE === "1";
  const saved =
    (showcase ? showcaseEnvironmentDisplayUrl(presentation.entry.target.label) : undefined) ??
    routeHttpBaseUrl(route) ??
    "";
  const [draft, setDraft] = useAtom(environmentDraftAtom(environmentId, `address:${routeId}`));
  const [busy, setBusy] = useState(false);
  const changed = editable && draft !== null && draft.trim() !== "" && draft.trim() !== saved;

  const leave = () => {
    if (navigation.isFocused()) navigation.goBack();
  };
  const report = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
    showReason(
      title,
      errorDisplayMessage(squashAtomCommandFailure(result), m) ??
        gt`The action could not be completed. Try again.`,
    );
  };
  const save = async () => {
    if (!changed || busy) return;
    Keyboard.dismiss();
    setBusy(true);
    const result = await onUpdateEnvironment(environmentId, { displayUrl: draft.trim() });
    setBusy(false);
    if (result._tag === "Success") {
      setDraft((current) => (current === draft ? null : current));
      leave();
    } else report(gt`Address not saved`, result);
  };
  const confirmRemove = () =>
    void Dialog.confirm({
      title: gt`Remove ${{ route: label }}?`,
      ...(address === null ? {} : { message: address }),
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () =>
        void removeRoute({ environmentId, routeId }).then((result) => {
          if (result._tag === "Success") leave();
          else report(gt`Could not remove the route`, result);
        }),
    });

  const ids = routes.map(({ target }) => connectionRouteId(target));
  const moves = rowMoves({ index: ids.indexOf(routeId), count: ids.length }).map(
    ({ id, title, to }) => ({
      id,
      title: m(title),
      icon: id === "up" || id === "top" ? "arrow.up" : "arrow.down",
      onPress: () => {
        const next = ids.filter((other) => other !== routeId);
        next.splice(to, 0, routeId);
        void reorder({ environmentId, routeIds: next });
      },
    }),
  );

  return (
    <SettingsScreen
      title={gt({ context: "a way to reach a machine" })`Route`}
      subtitle={presentation.entry.target.label}
      {...(changed
        ? {
            confirm: { label: gt`Save`, loading: busy, onPress: () => void save() },
          }
        : moves.length === 0
          ? {}
          : { menus: [{ title: gt`Route order`, icon: "ellipsis" as const, items: moves }] })}
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection
          separated
          footer={
            presentation.refusedRouteIds.includes(routeId)
              ? gt`The host refused this device's sign-in. Pair this address again with Add route.`
              : undefined
          }
        >
          <RouteRow
            route={route}
            presentation={presentation}
            failure={state.lastFailure}
            active={active}
            usable={!unused}
          />
          <ListRowLayout
            icon="link"
            label={gt({ context: "how a route was added" })`Added`}
            oneLine
            detail={
              isLearned(route)
                ? gt({ context: "how a route was added" })`Automatically`
                : gt({ context: "how a route was added" })`By pairing`
            }
          />
        </SettingsSection>
        {editable || address !== null ? (
          <SettingsSection title={gt`Address`}>
            {editable ? (
              <ListInputRow
                accessibilityLabel={gt`Address`}
                keyboard="url"
                placeholder="192.168.1.100:8080"
                value={draft ?? saved}
                disabled={busy}
                onChangeText={setDraft}
                onSubmit={() => void save()}
              />
            ) : (
              <Text selectable textRole="body" className="p-4">
                {address}
              </Text>
            )}
          </SettingsSection>
        ) : null}
        {activeRelay && !showcase && details?.relayPath ? (
          <SettingsSection separated>
            <ListRowLayout label={gt`Connection`} detail={details.address ?? label} />
            {details.relayPath.peerIp ? (
              <ListRowLayout label={gt`Peer address`} detail={details.relayPath.peerIp} />
            ) : null}
          </SettingsSection>
        ) : null}
        {canRemoveRoute(routes, route, unused) ? (
          <SettingsSection>
            <ListActionRow
              icon="trash"
              tone="danger"
              label={gt`Remove route`}
              disabled={busy}
              onPress={confirmRemove}
            />
          </SettingsSection>
        ) : null}
      </ScreenScrollView>
    </SettingsScreen>
  );
}
