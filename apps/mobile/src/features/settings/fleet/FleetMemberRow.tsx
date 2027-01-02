import {
  appFleetComputerAccessText,
  type AppFleetComputer,
  type FleetMemberAction,
  fleetMemberStatusDetail,
  fleetMemberStatusText,
} from "@supaterm/client-runtime/state/fleet";
import { ENVIRONMENT_ACTIONS } from "@supaterm/client-runtime/environment-page";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ExecutionEnvironmentPlatformOs } from "@supaterm/contracts/environment";
import type { FleetMember } from "@supaterm/contracts/fleet";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import { useAtomValue } from "@effect/atom-react";
import { type M, msg, type Msg, useGT, useMessages } from "gt-react-native";
import { Pressable } from "react-native";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../../components/EnvironmentMachineSymbol";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { type AppSymbolName, SymbolView } from "../../../components/ui/AppSymbol";
import { ListRowLayout, type RowTone } from "../../../components/ui/ListRowLayout";
import { Menu } from "../../../components/ui/Menu";
import { environmentPresentations } from "../../../state/presentation";
import { environmentStatusText } from "../../connection/environmentStatusText";

const ACTIONS: Record<
  Exclude<FleetMemberAction, "allow">,
  { readonly title: string | Msg; readonly icon: string }
> = {
  "turn-on": ENVIRONMENT_ACTIONS["turn-on"],
  "turn-off": ENVIRONMENT_ACTIONS["turn-off"],
  restore: { title: msg("Show on this device again"), icon: "eye" },
  forget: { title: msg("Remove from this device"), icon: "trash" },
  leave: { title: msg("Leave fleet"), icon: "xmark.circle" },
  remove: { title: msg("Remove from fleet"), icon: "xmark.circle" },
  "sign-out": { title: msg("Sign out"), icon: "xmark.circle" },
};

const TAKES_AWAY: ReadonlySet<FleetMemberAction> = new Set([
  "forget",
  "leave",
  "remove",
  "sign-out",
]);

export interface FleetRowStatus {
  readonly text: string;
  readonly tone: RowTone;
}

/** A member whose membership is not simply active, in words. */
export function membershipStatus(
  member: Pick<FleetMember, "status" | "kind">,
  resolve: M,
): FleetRowStatus | null {
  if (member.status === "active") return null;
  const gone = member.status === "removed" || member.status === "departed";
  return {
    text: gone
      ? fleetMemberStatusText(member.status, resolve)
      : [
          fleetMemberStatusText(member.status, resolve),
          fleetMemberStatusDetail(member.status, member.kind, resolve),
        ]
          .filter(Boolean)
          .join("\n"),
    tone: gone ? "muted" : "warning",
  };
}

/** What stands between this app and a computer of its fleet, or null when it is in use. */
export function appComputerStatus(computer: AppFleetComputer, resolve: M): FleetRowStatus | null {
  const membership = membershipStatus({ status: computer.status, kind: "computer" }, resolve);
  if (membership !== null) return membership;
  if (computer.access === "on" || computer.access === "separate") {
    if (computer.connection === null) {
      return { text: appFleetComputerAccessText("off", resolve), tone: "muted" };
    }
    return computer.connection === "connected"
      ? null
      : {
          text: environmentStatusText(
            { phase: computer.connection, error: null, traceId: null },
            resolve,
          ),
          tone: "muted",
        };
  }
  return { text: appFleetComputerAccessText(computer.access, resolve), tone: "muted" };
}

/** A computer draws as the kind of machine this app knows it to be, else by its system. */
export function useComputerSymbols() {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  return (
    environmentId: EnvironmentId | undefined,
    os: ExecutionEnvironmentPlatformOs | undefined,
  ): AppSymbolName => {
    const config =
      environmentId === undefined ? null : (presentations.get(environmentId)?.serverConfig ?? null);
    if (config !== null) return ENVIRONMENT_MACHINE_SYMBOLS[resolveEnvironmentMachineKind(config)];
    return ENVIRONMENT_MACHINE_SYMBOLS[
      os === "linux" ? "linux" : os === "darwin" || os === "windows" ? "desktop" : "server"
    ];
  };
}

/** Phones have no system of their own in a profile. Desktop apps and browsers do. */
export const appSymbol = (os: ExecutionEnvironmentPlatformOs | undefined): AppSymbolName =>
  os === undefined || os === "unknown" ? "iphone" : "desktopcomputer";

/** One member. Tapping it opens what can be done with it. */
export function FleetMemberRow(props: {
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly status: FleetRowStatus | null;
  readonly isThisApp?: boolean;
  /** Names the computer that `allow` lets it back into. */
  readonly hostLabel?: string | undefined;
  readonly actions: ReadonlyArray<FleetMemberAction>;
  readonly busy: boolean;
  /** Another change is running. */
  readonly disabled: boolean;
  readonly onAction: (action: FleetMemberAction) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const mark = props.isThisApp ? gt`This app` : undefined;
  const layout = (
    <ListRowLayout
      icon={props.icon}
      label={props.label}
      labelLines={2}
      description={props.status?.text}
      descriptionTone={props.status?.tone}
      detail={mark}
      accessory={
        props.busy ? (
          <AppActivityIndicator />
        ) : props.actions.length === 0 ? null : (
          <SymbolView
            name="ellipsis"
            size={16}
            tintColorClassName="accent-chevron"
            type="monochrome"
          />
        )
      }
    />
  );
  if (props.actions.length === 0 || props.busy || props.disabled) return layout;
  return (
    <Menu
      actions={props.actions.map((action) => ({
        id: action,
        title:
          action === "allow"
            ? gt`Allow on ${{ computer: props.hostLabel ?? "" }}`
            : m(ACTIONS[action].title),
        image: action === "allow" ? "checkmark.circle" : ACTIONS[action].icon,
        ...(TAKES_AWAY.has(action) ? { attributes: { destructive: true } } : {}),
      }))}
      onPressAction={({ nativeEvent }) => {
        const action = props.actions.find((candidate) => candidate === nativeEvent.event);
        if (action !== undefined) props.onAction(action);
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[props.label, mark, props.status?.text].filter(Boolean).join(", ")}
        accessibilityHint={gt`Opens actions`}
        className="active:opacity-70"
      >
        {layout}
      </Pressable>
    </Menu>
  );
}
