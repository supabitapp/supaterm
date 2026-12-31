import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { ReactNode } from "react";
import { cn } from "~/lib/utils";
import {
  useClientHostEnvironmentId,
  useEnvironmentIdentities,
  useEnvironmentMachine,
} from "../state/environments";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";

/** Badges an icon with the machine it belongs to, when that is not the one this client runs on. */
export function MachineBadgedIcon(props: {
  readonly environmentId: EnvironmentId;
  readonly children: ReactNode;
}) {
  const machine = useEnvironmentMachine(props.environmentId);
  const isRemoteHost = useClientHostEnvironmentId() !== props.environmentId;
  const showBadge = useEnvironmentIdentities().length > 1 && isRemoteHost;
  return (
    <span className="relative flex shrink-0">
      <span className={cn("flex", showBadge && "machine-badge-notch")}>{props.children}</span>
      {showBadge ? (
        <EnvironmentMachineIcon
          aria-hidden
          kind={machine}
          className="pointer-events-none absolute -right-1 -bottom-1.25 size-2.5 text-foreground"
        />
      ) : null}
    </span>
  );
}
