import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  type ConnectionRoute,
  connectionRouteId,
  connectionRouteKind,
  connectionRouteLabelText,
  connectionRouteLatencyLabel,
  type ConnectionRouteLatency,
  relayPathIsDirect,
  usableRoutes,
  connectionRoutes,
  type EnvironmentPresentation,
  pendingRouteOrder,
  type SupervisorConnectionState,
} from "@supaterm/client-runtime/connection";
import {
  CONNECTION_ROUTE_ICONS,
  connectionRouteStatus,
} from "@supaterm/client-runtime/environment-page";
import { dropIndex, gapShift, type RowPlace } from "@supaterm/client-runtime/grouped-row-drag";
import * as Haptics from "expo-haptics";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react-native";
import { useContext, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { HoldDragRow } from "../../components/ui/HoldDragRow";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { environmentCatalog } from "../../connection/catalog";
import { cn } from "../../lib/cn";
import { RowAction } from "../../components/ui/RowActions";
import { environmentSession } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "./components/SettingsSection";

type Place = RowPlace<{ readonly group: string; readonly id: string }>;

export function EnvironmentRoutesSection(props: {
  readonly presentation: EnvironmentPresentation;
  readonly active: ConnectionRoute | null;
  readonly failure: SupervisorConnectionState["lastFailure"];
  readonly onDragging: (routeId: string | null) => void;
  readonly onOpen: (routeId: string) => void;
  readonly onAdd: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { presentation, active } = props;
  const { entry, refusedRouteIds } = presentation;
  const { environmentId } = entry.target;
  const reorder = useAtomCommand(environmentCatalog.reorderRoutes, "route reorder");
  const registry = useContext(RegistryContext);
  const saved = connectionRoutes(entry);
  const activeId = active === null ? null : connectionRouteId(active.target);
  const usable = usableRoutes(entry);
  const usableIds = new Set(usable.map(({ target }) => connectionRouteId(target)));
  const savedIds = saved.map((route) => connectionRouteId(route.target));
  const [pending, setPending] = useState<ReadonlyArray<string> | null>(null);
  const shownPending = pendingRouteOrder(pending, savedIds);
  if (pending !== null && shownPending === null) setPending(null);
  const order = shownPending ?? savedIds;
  const byId = new Map(saved.map((route) => [connectionRouteId(route.target), route]));
  const { fontScale } = useWindowDimensions();
  const lines = fontScale >= 1.5 ? 46 : 24;
  const rowHeight = Math.max(56, Math.ceil(lines * fontScale) + 32);
  const [drag, setDrag] = useState<{ readonly place: Place; readonly translation: number } | null>(
    null,
  );
  if (drag !== null && !order.includes(drag.place.row.id)) setDrag(null);
  const to = drag === null ? 0 : dropIndex(drag.place, drag.translation, rowHeight);

  const drop = (place: Place, translation: number, cancelled: boolean) => {
    if (drag?.place.row.id !== place.row.id) return;
    setDrag(null);
    props.onDragging(null);
    const target = dropIndex(place, translation, rowHeight);
    if (cancelled || target === place.index) return;
    const next = order.filter((id) => id !== place.row.id);
    next.splice(target, 0, place.row.id);
    setPending(next);
    void reorder({ environmentId, routeIds: next }).then((result) => {
      if (result._tag === "Failure") setPending(null);
    });
  };

  return (
    <SettingsSection
      title={gt`Routes`}
      trailing={
        <RowAction
          variant="plain"
          label={gt({ context: "verb, measures route latency again" })`Refresh`}
          accessibilityLabel={gt`Refresh route latency`}
          onPress={() => {
            for (const route of usable) {
              registry.refresh(
                environmentSession.routeLatencyAtoms(
                  route,
                  connectionRouteId(route.target) === activeId,
                ).resultAtom,
              );
            }
          }}
        />
      }
      footer={
        order.length > 1 ? gt`Tried from top to bottom. Hold and drag to reorder.` : undefined
      }
    >
      {order.map((id, index) => {
        const route = byId.get(id);
        if (route === undefined) return null;
        const place: Place = { row: { group: "routes", id }, index, count: order.length };
        const lifted = drag?.place.row.id === id;
        const status = connectionRouteStatus(
          route,
          {
            enabled: entry.enabled && usableIds.has(id),
            connected: active !== null,
            active,
            refusedRouteIds,
            failure: props.failure,
          },
          m,
        );
        return (
          <HoldDragRow
            key={id}
            enabled={order.length > 1}
            height={rowHeight}
            offset={lifted ? drag.translation : gapShift(place, drag?.place ?? null, to, rowHeight)}
            glides={drag !== null && !lifted}
            raised={lifted}
            onStart={(_view, translation) => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              setDrag({ place, translation });
              props.onDragging(id);
            }}
            onMove={(translation) => setDrag({ place, translation })}
            onEnd={(translation, cancelled) => drop(place, translation, cancelled)}
          >
            <View className={cn("flex-1 justify-center bg-grouped-card", lifted && "shadow-md")}>
              <RouteRow
                route={route}
                status={status}
                usable={usableIds.has(id)}
                active={id === activeId}
                held={order.length > 1}
                onPress={() => props.onOpen(id)}
              />
              <View
                className="absolute bottom-0 left-4 right-0 bg-border-subtle"
                style={{ height: StyleSheet.hairlineWidth }}
              />
            </View>
          </HoldDragRow>
        );
      })}
      <ListActionRow icon="plus" label={gt`Add route`} onPress={props.onAdd} />
    </SettingsSection>
  );
}

const NO_LATENCY = Atom.make<ConnectionRouteLatency | null>(null);

function RouteRow(props: {
  readonly route: ConnectionRoute;
  readonly status: ReturnType<typeof connectionRouteStatus>;
  readonly usable: boolean;
  readonly active: boolean;
  readonly held: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { route, status, active, usable } = props;
  const path = useAtomValue(environmentSession.relayRouteTransportAtom(route));
  const measured = useAtomValue(
    usable ? environmentSession.routeLatencyAtoms(route, active).latencyAtom : NO_LATENCY,
  );
  const kind = connectionRouteKind(route);
  const state = active && relayPathIsDirect(path?.via) ? gt`Direct, encrypted` : status?.text;
  const latency = usable ? connectionRouteLatencyLabel(measured, m) : null;
  const detail = [state, latency].filter(Boolean).join(" · ");
  return (
    <ListRow
      icon={kind === "vpn" ? { ios: "lock.shield", android: "lock" } : CONNECTION_ROUTE_ICONS[kind]}
      label={connectionRouteLabelText(route, m)}
      oneLine
      held={props.held}
      detail={detail}
      detailTone={status?.tone ?? "muted"}
      onPress={props.onPress}
    />
  );
}
