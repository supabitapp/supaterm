import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentConnectionPhase,
  hostFreezeNotice,
} from "@supaterm/client-runtime/connection";
import {
  ENVIRONMENT_ACTIONS,
  type EnvironmentAction,
  environmentListLine,
  environmentRowActions,
  type EnvironmentStatusLine,
  environmentSwipeActions,
} from "@supaterm/client-runtime/environment-page";
import { isFleetEntry, turnsOnWhenOpened } from "@supaterm/client-runtime/state/fleet";
import { ENVIRONMENT_MACHINE_KIND_LABELS } from "@supaterm/client-runtime/environment-identity";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { useGT, useMessages } from "gt-react-native";
import { useRef } from "react";
import { useWindowDimensions, View } from "react-native";
import { useResolveClassNames } from "uniwind";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ListRow } from "../../components/ui/ListRow";
import { Menu } from "../../components/ui/Menu";
import { environmentPresentations } from "../../state/presentation";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { ConnectionStatusDot } from "../connection/ConnectionStatusDot";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { useEnvironmentAccess, type useEnvironmentActions } from "./environmentActions";

function MachineTile(props: {
  readonly kind: EnvironmentMachineKind;
  readonly phase: EnvironmentConnectionPhase | null;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="size-[48px]"
    >
      <View className="size-[46px] items-center justify-center rounded-[13px] border-continuous bg-screen">
        <EnvironmentMachineSymbol
          kind={props.kind}
          size={24}
          tintColorClassName="accent-foreground"
        />
      </View>
      {props.phase === null ? null : (
        <View className="absolute bottom-0 right-0 size-[15px] items-center justify-center rounded-full bg-grouped-card">
          <ConnectionStatusDot state={props.phase} pulse={false} size={10} />
        </View>
      )}
    </View>
  );
}

export function useOpenSwipe() {
  const open = useRef<SwipeableMethods | null>(null);
  return {
    close: () => open.current?.close(),
    handlers: {
      onSwipeableWillOpen: (methods: SwipeableMethods) => {
        if (open.current !== methods) open.current?.close();
        open.current = methods;
      },
      onSwipeableClose: (methods: SwipeableMethods) => {
        if (open.current === methods) open.current = null;
      },
    },
  };
}

export function EnvironmentListRow(props: {
  readonly environment: ConnectedEnvironmentSummary;
  readonly runAction: ReturnType<typeof useEnvironmentActions>["run"];
  readonly swipe: ReturnType<typeof useOpenSwipe>["handlers"];
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const cardColor = useResolveClassNames("bg-grouped-card").backgroundColor;
  const { width } = useWindowDimensions();
  const { environment, onOpen, runAction } = props;
  const { environmentId, environmentLabel: label, connectionState: phase } = environment;
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  const serverConfig = presentation?.serverConfig ?? null;
  const kind = resolveEnvironmentMachineKind(serverConfig);
  const access = useEnvironmentAccess(environmentId, presentation);
  const off = !environment.isEnabled && phase !== "unsupported";
  const inFleet = presentation !== null && isFleetEntry(presentation.entry);
  const ready = off && turnsOnWhenOpened(presentation?.entry);
  const freeze =
    access.connected && process.env.EXPO_PUBLIC_SHOWCASE !== "1"
      ? hostFreezeNotice(label, serverConfig?.lastEventLoopStall, m)
      : null;
  const line: EnvironmentStatusLine =
    presentation?.entry.serverUpdateRequired === true && !off
      ? { text: gt`Update required`, tone: "warning" }
      : freeze !== null
        ? { text: freeze.title, tone: "warning" }
        : ready
          ? { text: gt`Ready to turn on`, tone: "muted" }
          : environmentListLine(
              presentation ?? {
                entry: { enabled: environment.isEnabled },
                connection: { phase },
              },
              access.route,
              m,
            );
  const run = (action: EnvironmentAction) => runAction(action, environmentId, { onRename: onOpen });
  const swipeAction = (action: EnvironmentAction) => {
    const title =
      action === "remove"
        ? gt({ context: "verb, swipe action" })`Remove`
        : m(ENVIRONMENT_ACTIONS[action].title);
    return {
      accessibilityLabel: `${title}, ${label}`,
      icon: ENVIRONMENT_ACTIONS[action].icon,
      label: title,
      ...(action === "remove" ? { tone: "danger" as const } : {}),
      onPress: () => run(action),
    };
  };
  const [primary, ...rest] = environmentSwipeActions(access.actions).map(swipeAction);
  const [secondary, last] = rest;
  if (primary === undefined) return null;
  return (
    <ThreadSwipeable
      resetKey={environmentId}
      threadKey={`environment:${environmentId}`}
      threadTitle={label}
      backgroundColor={cardColor ?? "transparent"}
      fullSwipeWidth={width - 40}
      fullSwipeAction={access.actions.canSwitch ? "primary" : "none"}
      onDelete={() => run("remove")}
      {...props.swipe}
      primaryAction={primary}
      secondaryAction={secondary ?? null}
      {...(last === undefined ? {} : { lastAction: last })}
    >
      {(_close, accessibility) => (
        <Menu
          shouldOpenOnLongPress
          actions={environmentRowActions({
            ...access.actions,
            canRename: access.canRename,
          }).map((action) => ({
            id: action,
            title: m(ENVIRONMENT_ACTIONS[action].title),
            image: ENVIRONMENT_ACTIONS[action].icon,
            ...(action === "remove" ? { attributes: { destructive: true } } : {}),
          }))}
          onPressAction={({ nativeEvent }) => run(nativeEvent.event as EnvironmentAction)}
        >
          <ListRow
            {...accessibility}
            tile={<MachineTile kind={kind} phase={off ? null : phase} />}
            label={label}
            description={line.text}
            detail={
              inFleet
                ? gt({ context: "a group of the user's own computers" })`Fleet`
                : access.connected && serverConfig
                  ? m(ENVIRONMENT_MACHINE_KIND_LABELS[kind])
                  : undefined
            }
            descriptionTone={line.tone}
            oneLine
            dimmed={off && !ready}
            onPress={onOpen}
          />
        </Menu>
      )}
    </ThreadSwipeable>
  );
}
