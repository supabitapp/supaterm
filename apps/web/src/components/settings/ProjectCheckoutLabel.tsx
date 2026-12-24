import { fileDisplayName } from "@supaterm/shared/path";
import { useGT } from "gt-react";

import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import { useEnvironments } from "../../state/environments";
import { textDirection } from "../../textDirection";
import { Badge } from "../ui/badge";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { TooltipPath } from "../ui/tooltip";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";

export function ProjectCheckoutTitle({
  member,
  showEnvironment,
}: {
  readonly member: SidebarProjectGroupMember;
  readonly showEnvironment: boolean;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const environment = environments.find((entry) => entry.environmentId === member.environmentId);
  const name = fileDisplayName(member.workspaceRoot);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 truncate" dir={textDirection(name)}>
        {name}
      </span>
      {showEnvironment ? (
        <Badge size="sm" variant="outline">
          <bdi>
            {environment
              ? settingsScopeEnvironmentLabel(environment, environments)
              : (member.environmentLabel ?? gt`Environment`)}
          </bdi>
        </Badge>
      ) : null}
    </span>
  );
}

export function ProjectCheckoutPath({ workspaceRoot }: { readonly workspaceRoot: string }) {
  return (
    <SharedTooltipTrigger
      render={<span className="flex min-w-0" />}
      label={<TooltipPath>{workspaceRoot}</TooltipPath>}
    >
      <MiddleTruncate dir="ltr" value={workspaceRoot} showTitle={false} />
    </SharedTooltipTrigger>
  );
}
