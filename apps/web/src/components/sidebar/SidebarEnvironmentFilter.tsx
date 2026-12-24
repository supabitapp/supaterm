import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import { useGT } from "gt-react";

import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { MenuCheckboxItem, MenuSub, MenuSubPopup, MenuSubTrigger } from "../ui/menu";

export function SidebarEnvironmentFilter(props: {
  readonly label: string;
  readonly selectedCount: number;
  readonly environments: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }[];
  readonly excludedEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly machineByEnvironmentId: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>;
  readonly primaryEnvironmentId: EnvironmentId | null;
  readonly onChange: (excludedIds: ReadonlySet<EnvironmentId>) => void;
}) {
  const gt = useGT();
  const allSelected = props.selectedCount === props.environments.length;
  return (
    <MenuSub>
      <MenuSubTrigger>
        <span className="flex-1">{gt`Show environment`}</span>
        <span dir="auto" className="ml-6 max-w-32 truncate text-muted-foreground">
          {props.label}
        </span>
      </MenuSubTrigger>
      <MenuSubPopup className="max-w-[min(18rem,var(--available-width))]">
        <MenuCheckboxItem
          closeOnClick={false}
          checked={allSelected}
          onCheckedChange={(checked) =>
            props.onChange(
              checked
                ? new Set()
                : new Set([
                    ...props.excludedEnvironmentIds,
                    ...props.environments.map((environment) => environment.environmentId),
                  ]),
            )
          }
        >
          {gt`All environments`}
        </MenuCheckboxItem>
        {props.environments.map((environment) => (
          <MenuCheckboxItem
            key={environment.environmentId}
            closeOnClick={false}
            checked={!props.excludedEnvironmentIds.has(environment.environmentId)}
            onCheckedChange={(checked) => {
              const next = new Set(props.excludedEnvironmentIds);
              if (checked) next.delete(environment.environmentId);
              else next.add(environment.environmentId);
              props.onChange(next);
            }}
          >
            <span className="flex min-w-0 items-center gap-2">
              <EnvironmentMachineIcon
                aria-hidden
                kind={props.machineByEnvironmentId.get(environment.environmentId) ?? "server"}
                className="size-3.5 shrink-0 text-muted-foreground"
              />
              <span dir="auto" className="truncate">
                {environment.label}
              </span>
              {environment.environmentId === props.primaryEnvironmentId ? (
                <span className="text-xs text-muted-foreground">{gt`This machine`}</span>
              ) : null}
            </span>
          </MenuCheckboxItem>
        ))}
      </MenuSubPopup>
    </MenuSub>
  );
}
