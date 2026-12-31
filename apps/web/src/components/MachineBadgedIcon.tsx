import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import type { ReactNode } from "react";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";

/** Cuts a notch for the badge, so it reads on any background: translucent, highlighted or plain. */
export function MachineBadgedIcon(props: {
  readonly machine: EnvironmentMachineKind | null;
  readonly children: ReactNode;
}) {
  if (props.machine === null) return props.children;
  return (
    <span className="relative flex shrink-0">
      <span className="flex mask-[radial-gradient(circle_at_calc(100%-1px)_100%,transparent_5.75px,black_6.25px)]">
        {props.children}
      </span>
      <EnvironmentMachineIcon
        aria-hidden
        data-machine-badge={props.machine}
        kind={props.machine}
        className="pointer-events-none absolute -right-1 -bottom-1.25 size-2.5 text-foreground"
      />
    </span>
  );
}
