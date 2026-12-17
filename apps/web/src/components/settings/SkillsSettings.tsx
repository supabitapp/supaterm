import type { OrchestrationSkillsEnvironment } from "@supaterm/client-runtime/orchestrationSkills";
import { CheckIcon, InfoIcon } from "@supaterm/icons";
import { useOrchestrationSkills } from "../../state/useOrchestrationSkills";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { T, useGT } from "gt-react";

function SelectedEnvironmentSkills({
  environments,
}: {
  environments: readonly OrchestrationSkillsEnvironment[];
}) {
  const gt = useGT();
  const skills = useOrchestrationSkills(environments, serverEnvironment);
  const busy = skills.pending !== null;
  return (
    <SettingsRow
      title={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {gt`Committee and advisor`}
          {skills.pending === "Status" ? (
            <span className="text-xs font-normal text-muted-foreground">{gt`Checking…`}</span>
          ) : !busy && skills.installed ? (
            <span className="inline-flex items-center gap-1 text-xs text-success-foreground">
              <CheckIcon aria-hidden="true" className="size-3.5" />
              {gt`Installed`}
            </span>
          ) : null}
        </span>
      }
      description={gt`Skills that let your agents ask other agents for a second opinion or a plan.`}
      status={
        skills.notices.length > 0 ? (
          <div className="flex items-start gap-1.5 leading-normal" role="status">
            <InfoIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <div className="max-w-prose space-y-1 text-pretty">
              {skills.notices.map((notice) => (
                <p key={notice}>{notice}</p>
              ))}
            </div>
          </div>
        ) : undefined
      }
      control={
        skills.canUninstall || skills.canInstall || skills.error ? (
          <div className="flex flex-wrap items-center gap-2">
            {skills.canUninstall ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void skills.request("Uninstall")}
              >
                {skills.pending === "Uninstall" ? gt`Uninstalling…` : gt`Uninstall`}
              </Button>
            ) : null}
            {skills.canInstall ? (
              <Button size="sm" disabled={busy} onClick={() => void skills.request("Install")}>
                {skills.pending === "Install" ? gt`Installing…` : gt`Install`}
              </Button>
            ) : null}
            {skills.error ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void skills.request("Status")}
              >
                <T>Retry</T>
              </Button>
            ) : null}
          </div>
        ) : undefined
      }
    />
  );
}

export function SkillsSettingsPanel() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const { environments, connectedEnvironments } = useSettingsScope();
  const offline = environments.filter(
    (environment) =>
      !connectedEnvironments.some(
        (connected) => connected.environmentId === environment.environmentId,
      ),
  );
  return (
    <SettingsPageContainer>
      <SettingsSection {...searchableSetting("orchestration-skills")}>
        {connectedEnvironments.length === 0 ? (
          <SettingsRow
            title={gt`Committee and advisor`}
            description={gt`Connect to an environment to install supaterm-commitee and supaterm-advisor skills.`}
          />
        ) : (
          <SelectedEnvironmentSkills
            key={connectedEnvironments
              .map((environment) => environment.environmentId)
              .sort()
              .join(",")}
            environments={connectedEnvironments}
          />
        )}
        {offline.length > 0 ? (
          <SettingsRow
            title={gt`Offline environments`}
            description={gt`Skipped: ${{ environments: offline.map((environment) => environment.label).join(", ") }}. Reconnect and install again to include them.`}
          />
        ) : null}
      </SettingsSection>
    </SettingsPageContainer>
  );
}
