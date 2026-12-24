import * as Dialog from "../../components/ui/Dialog";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  canRemoveRoute,
  type ConnectionRoute,
  type ConnectionRouteKind,
  connectionRouteAddress,
  connectionRouteId,
  connectionRouteKind,
  connectionRouteLabelText,
  connectionRoutes,
  isLearned,
  pendingRouteOrder,
  relayPathIsDirect,
  usableRoutes,
  connectionRouteLatencyLabel,
  type ConnectionRouteLatency,
} from "@supaterm/client-runtime/connection";
import { type EnvironmentId, sessionGrantsScope } from "@supaterm/contracts";
import {
  AUTH_SCOPE_OPTIONS,
  sessionPermissionsUnavailableMessage,
} from "@supaterm/shared/authScopeOptions";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import * as Haptics from "expo-haptics";
import { useContext, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import Reanimated, { ReduceMotion, useAnimatedStyle, withTiming } from "react-native-reanimated";

import { type AppSymbolName, SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { DisclosureChevron } from "../../components/ui/DisclosureChevron";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { RowAction } from "../../components/ui/RowActions";
import { StatusPill } from "../../components/StatusPill";
import { environmentCatalog } from "../../connection/catalog";
import { cn } from "../../lib/cn";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { connectionTone } from "../connection/connectionTone";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { SettingsDragHandle } from "./components/SettingsDragHandle";
import { SettingsSection } from "./components/SettingsSection";
import { T, useGT, useMessages } from "gt-react-native";

const NO_LATENCY = Atom.make<ConnectionRouteLatency | null>(null);

const ICON_SIZE = Platform.OS === "android" ? 24 : 20;
const REMOVE_SIZE = 20;

const ROUTE_ICONS: Record<ConnectionRouteKind, AppSymbolName> = {
  loopback: "desktopcomputer",
  lan: "wifi",
  tailnet: "point.3.connected.trianglepath.dotted",
  vpn: { ios: "lock.shield", android: "lock" },
  public: "globe",
  relay: { ios: "lock", android: "lock" },
  ssh: "terminal",
};

/**
 * The ways this device reaches an environment, preferred first. Edit shows
 * drag handles and remove buttons; Add route pairs this machine over another address.
 */
export function EnvironmentRoutesSection({
  environmentId,
  connected,
  onAddRoute,
}: {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly onAddRoute: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const registry = useContext(RegistryContext);
  const entry = useAtomValue(environmentCatalog.catalogValueAtom).entries.get(environmentId);
  const prepared = useAtomValue(environmentSession.preparedConnectionValueAtom(environmentId));
  const refusedRouteIds =
    useAtomValue(environmentPresentations.presentationAtom(environmentId))?.refusedRouteIds ?? [];
  const sessionResult = useAtomValue(environmentSession.sessionStateAtom(environmentId));
  const session = AsyncResult.getOrElse(sessionResult, () => null);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const reorder = useAtomCommand(environmentCatalog.reorderRoutes, "route reorder");
  const removeRoute = useAtomCommand(environmentCatalog.removeRoute, "route removal");
  const [editing, setEditing] = useState(false);
  const saved = entry === undefined ? [] : connectionRoutes(entry);
  const savedIds = saved.map((route) => connectionRouteId(route.target));
  const [pending, setPending] = useState<ReadonlyArray<string> | null>(null);
  const shownPending = pendingRouteOrder(pending, savedIds);
  // Dropped during render so a stale order never outlives the save it was for.
  if (pending !== null && shownPending === null) setPending(null);
  // One route has no Done button, so edit mode ends with the list that needed it.
  if (editing && saved.length <= 1) setEditing(false);
  const order = shownPending ?? savedIds;
  const [drag, setDrag] = useState<{ readonly id: string; readonly translation: number } | null>(
    null,
  );
  const [heights, setHeights] = useState<ReadonlyMap<string, number>>(() => new Map());
  // Remount dropped rows so data order and cleared drag offsets change together without flashing.
  const [drops, setDrops] = useState(0);
  if (entry === undefined) return null;

  const byId = new Map(saved.map((route) => [connectionRouteId(route.target), route]));
  const routes = order.flatMap((id) => byId.get(id) ?? []);
  const usable = new Set(usableRoutes(entry).map((route) => connectionRouteId(route.target)));
  const activeRouteId =
    connected && Option.isSome(prepared) ? connectionRouteId(prepared.value.target) : null;

  const commit = (next: ReadonlyArray<string>) => {
    setPending(next);
    void reorder({ environmentId, routeIds: next }).then((result) => {
      if (result._tag === "Failure") setPending(null);
    });
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    void Haptics.selectionAsync();
    commit(next);
  };
  const dropIndex = (from: number, translation: number) => {
    const step = translation > 0 ? 1 : -1;
    let to = from;
    let remaining = Math.abs(translation);
    while (to + step >= 0 && to + step < order.length) {
      const next = heights.get(order[to + step]!) ?? 0;
      if (next === 0 || remaining < next / 2) break;
      remaining -= next;
      to += step;
    }
    return to;
  };
  const confirmRemove = (route: ConnectionRoute) =>
    Dialog.alert(
      gt`Remove ${{ route: connectionRouteLabelText(route, messages) }}?`,
      connectionRouteAddress(route) ?? undefined,
      [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: gt`Remove`,
          style: "destructive",
          onPress: () =>
            void removeRoute({ environmentId, routeId: connectionRouteId(route.target) }),
        },
      ],
    );

  const dragFrom = drag === null ? -1 : order.indexOf(drag.id);
  const dragTo = drag === null ? -1 : dropIndex(dragFrom, drag.translation);

  return (
    <>
      <SettingsSection
        title={gt`Routes`}
        trailing={
          <>
            <RowAction
              variant="plain"
              label={gt({ context: "verb, measures route latency again" })`Refresh`}
              accessibilityLabel={gt`Refresh route latency`}
              className={routes.length > 1 ? "px-2" : undefined}
              onPress={() => {
                for (const route of routes) {
                  registry.refresh(
                    environmentSession.routeLatencyAtoms(
                      route,
                      connectionRouteId(route.target) === activeRouteId,
                    ).resultAtom,
                  );
                }
              }}
            />
            {routes.length > 1 ? (
              <RowAction
                variant="plain"
                label={editing ? gt`Done` : gt`Edit`}
                onPress={() => setEditing((value) => !value)}
              />
            ) : null}
          </>
        }
      >
        {routes.map((route, index) => {
          const id = connectionRouteId(route.target);
          const unused = !usable.has(connectionRouteId(route.target));
          const lifted = drag === null ? 0 : (heights.get(drag.id) ?? 0);
          const shift =
            dragFrom === -1 || index === dragFrom
              ? 0
              : dragFrom < dragTo && index > dragFrom && index <= dragTo
                ? -lifted
                : dragFrom > dragTo && index < dragFrom && index >= dragTo
                  ? lifted
                  : 0;
          return (
            <RouteRow
              key={`${id}:${drops}`}
              route={route}
              position={index + 1}
              count={routes.length}
              inUse={id === activeRouteId}
              unused={unused}
              refused={refusedRouteIds.includes(id)}
              editing={editing}
              offset={index === dragFrom ? (drag?.translation ?? 0) : shift}
              lifted={index === dragFrom}
              onHeight={(height) =>
                setHeights((current) =>
                  current.get(id) === height ? current : new Map(current).set(id, height),
                )
              }
              onDragStart={() => {
                void Haptics.selectionAsync();
                setDrag({ id, translation: 0 });
              }}
              onDragMove={(translation) => setDrag({ id, translation })}
              onDragEnd={(translation, cancelled) => {
                setDrag(null);
                setDrops((count) => count + 1);
                if (!cancelled) move(index, dropIndex(index, translation));
              }}
              onStep={(direction) => move(index, direction === "up" ? index - 1 : index + 1)}
              onRemove={
                canRemoveRoute(routes, route, unused) ? () => confirmRemove(route) : undefined
              }
            />
          );
        })}
        {routes.length > 0 ? <ListRowSeparator hasLeading /> : null}
        <SettingsActionRow icon="plus" label={gt`Add route`} onPress={onAddRoute} />
      </SettingsSection>
      <SettingsSection>
        <SettingsActionRow
          icon={ROUTE_ICONS.vpn}
          label={gt`Your permissions`}
          accessibilityState={{ expanded: permissionsOpen }}
          accessory={
            <DisclosureChevron
              expanded={permissionsOpen}
              size={14}
              tintColorClassName="accent-chevron"
            />
          }
          onPress={() => setPermissionsOpen((open) => !open)}
        />
        {permissionsOpen ? (
          <View className="gap-2 pl-13 pr-4 pb-3">
            {activeRouteId !== null &&
            sessionResult._tag !== "Failure" &&
            !sessionResult.waiting &&
            session?.authenticated ? (
              <>
                <Text textRole="footnote" className="text-foreground-muted">
                  <T>
                    Applies to the route marked In use. Other routes may have different permissions
                    and have not been checked.
                  </T>
                </Text>
                {AUTH_SCOPE_OPTIONS.map(({ scope, title }) => (
                  <Text key={scope} textRole="footnote" className="text-foreground">
                    {sessionGrantsScope(session, scope)
                      ? gt`${{ scope: messages(title) }}: Allowed`
                      : gt`${{ scope: messages(title) }}: Not granted`}
                  </Text>
                ))}
              </>
            ) : (
              <Text textRole="footnote" className="text-foreground-muted">
                {sessionPermissionsUnavailableMessage(
                  {
                    connected: activeRouteId !== null,
                    failed: sessionResult._tag === "Failure",
                    rejected:
                      sessionResult._tag !== "Failure" &&
                      !sessionResult.waiting &&
                      session?.authenticated === false,
                  },
                  messages,
                )}
              </Text>
            )}
          </View>
        ) : null}
      </SettingsSection>
    </>
  );
}

function RouteRow(props: {
  readonly route: ConnectionRoute;
  readonly position: number;
  readonly count: number;
  readonly inUse: boolean;
  readonly unused: boolean;
  readonly refused: boolean;
  readonly editing: boolean;
  readonly offset: number;
  readonly lifted: boolean;
  readonly onHeight: (height: number) => void;
  readonly onDragStart: () => void;
  readonly onDragMove: (translation: number) => void;
  readonly onDragEnd: (translation: number, cancelled: boolean) => void;
  readonly onStep: (direction: "up" | "down") => void;
  readonly onRemove: (() => void) | undefined;
}) {
  const messages = useMessages();
  const gt = useGT();
  const { route, lifted, offset } = props;
  const label = connectionRouteLabelText(route, messages);
  const via = useAtomValue(environmentSession.relayRouteTransportAtom(route))?.via;
  const address = connectionRouteAddress(route);
  // A route a connect skips has no speed worth measuring.
  const measured = useAtomValue(
    props.unused
      ? NO_LATENCY
      : environmentSession.routeLatencyAtoms(route, props.inUse).latencyAtom,
  );
  const latency = props.unused ? "" : connectionRouteLatencyLabel(measured, messages);
  const direct = relayPathIsDirect(via);
  const detail =
    address === null
      ? isLearned(route)
        ? gt`Found automatically`
        : null
      : isLearned(route)
        ? gt`${{ address }} · found automatically`
        : address;
  const refusedHint = props.refused
    ? gt`The host refused this device's sign-in. Pair this address again with Add route.`
    : null;
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: lifted
          ? offset
          : withTiming(offset, { duration: 160, reduceMotion: ReduceMotion.System }),
      },
    ],
    zIndex: lifted ? 1 : 0,
  }));
  return (
    <Reanimated.View
      style={style}
      onLayout={(event) => props.onHeight(event.nativeEvent.layout.height)}
      className={cn("flex-row items-center gap-3 pl-4", lifted && "bg-grouped-card shadow-md")}
    >
      {props.position > 1 && !props.editing ? (
        <View className="absolute top-0 right-0 left-13 h-px bg-separator" />
      ) : null}
      {props.editing && props.onRemove ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Remove ${{ route: label }} route`}
          hitSlop={12}
          onPress={props.onRemove}
          className="active:opacity-70"
        >
          <SymbolView
            name="xmark.circle.fill"
            size={REMOVE_SIZE}
            tintColorClassName="accent-danger-foreground"
            type="monochrome"
          />
        </Pressable>
      ) : props.editing ? (
        <View style={{ width: REMOVE_SIZE }} />
      ) : null}
      <View
        accessible
        accessibilityLabel={[
          label,
          address,
          isLearned(route) ? gt`Found automatically` : null,
          props.inUse ? gt`In use` : null,
          direct ? gt`Direct, encrypted` : null,
          props.unused ? gt`Not used` : gt`Latency: ${{ latency }}`,
          props.refused ? gt`Sign-in refused` : null,
          gt`Route ${{ position: props.position }} of ${{ count: props.count }}`,
          refusedHint,
        ]
          .filter((part) => part !== null)
          .join(", ")}
        className={cn(
          "min-w-0 flex-1 flex-row items-center gap-3 py-3",
          detail !== null ? "android:min-h-18" : "android:min-h-14",
          !props.editing && "pr-4",
        )}
      >
        <View className="size-6 items-center justify-center">
          <SymbolView
            name={ROUTE_ICONS[connectionRouteKind(route)]}
            size={ICON_SIZE}
            tintColorClassName="accent-icon"
            type="monochrome"
            weight="regular"
          />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
            <Text
              textRole="body"
              className={cn("shrink", props.unused ? "text-foreground-muted" : "text-foreground")}
            >
              {label}
            </Text>
            {props.inUse ? (
              <StatusPill
                {...connectionTone("connected", messages)}
                label={gt`In use`}
                size="compact"
              />
            ) : null}
            {direct ? (
              <Text textRole="footnote" className="shrink-0 text-foreground-muted">
                <T context="connection route that reaches the machine without a relay">Direct</T>
              </Text>
            ) : null}
            {props.unused ? (
              <StatusPill
                {...connectionTone("unsupported", messages)}
                label={gt({ context: "connection route status" })`Not used`}
                size="compact"
              />
            ) : null}
            {props.refused ? (
              <StatusPill
                {...connectionTone("error", messages)}
                label={gt`Sign-in refused`}
                size="compact"
              />
            ) : null}
            {props.unused ? null : (
              <Text
                textRole="footnote"
                className="ml-auto shrink text-right tabular-nums text-foreground-muted"
              >
                {latency}
              </Text>
            )}
          </View>
          {detail !== null ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {detail}
            </Text>
          ) : null}
          {refusedHint !== null ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {refusedHint}
            </Text>
          ) : null}
        </View>
      </View>
      {props.editing ? (
        <SettingsDragHandle
          title={label}
          canMoveUp={props.position > 1}
          canMoveDown={props.position < props.count}
          onStart={props.onDragStart}
          onMove={props.onDragMove}
          onEnd={props.onDragEnd}
          onStep={props.onStep}
        />
      ) : null}
    </Reanimated.View>
  );
}
