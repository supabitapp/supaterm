import {
  ORCHESTRATION_SKILLS_DOCS_URL,
  orchestrationSkillsDescription,
  orchestrationSkillsSwitch,
  type OrchestrationSkillsEnvironment,
} from "@supaterm/client-runtime/orchestrationSkills";
import { InfoIcon } from "@supaterm/icons";
import { useOrchestrationSkills } from "../../state/useOrchestrationSkills";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { SettingsSwitch } from "./SettingsSwitch";
import { useSearchableSetting } from "./settingsSearch";
import { SettingsRow } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { T, useGT, useMessages } from "gt-react";

function SelectedEnvironmentSkills({
  environments,
  offline,
}: {
  environments: readonly OrchestrationSkillsEnvironment[];
  offline: readonly { readonly label: string }[];
}) {
  const gt = useGT();
  const m = useMessages();
  const skills = useOrchestrationSkills(environments, serverEnvironment);
  const toggle = orchestrationSkillsSwitch(skills);
  const searchableSetting = useSearchableSetting();
  const { id, title } = searchableSetting("orchestration-skills");
  const notices =
    offline.length > 0
      ? [
          ...skills.notices,
          gt`Offline: ${{ environments: offline.map((environment) => environment.label).join(", ") }}. Reconnect to change them.`,
        ]
      : skills.notices;
  return (
    <SettingsRow
      id={id}
      title={title}
      description={
        <>
          {m(orchestrationSkillsDescription("/supaterm-commitee", "/supaterm-advisor"))}{" "}
          <a
            href={ORCHESTRATION_SKILLS_DOCS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2"
          >
            <T>Learn more</T>
          </a>
        </>
      }
      status={
        notices.length > 0 ? (
          <div className="flex items-start gap-1.5 leading-normal" role="status">
            <InfoIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <div className="max-w-prose space-y-1 text-pretty">
              {notices.map((notice) => (
                <p key={notice}>{notice}</p>
              ))}
            </div>
          </div>
        ) : undefined
      }
      control={
        <>
          {skills.pending === "Status" ? (
            <span className="text-xs text-muted-foreground">
              <T>Checking…</T>
            </span>
          ) : null}
          {skills.pending === null && toggle.value === null ? (
            <Button variant="outline" size="sm" onClick={() => void skills.request("Uninstall")}>
              {gt({ context: "verb, turns a setting off" })`Turn off`}
            </Button>
          ) : null}
          {skills.pending === null && skills.error ? (
            <Button variant="outline" size="sm" onClick={() => void skills.request("Status")}>
              <T>Retry</T>
            </Button>
          ) : null}
          {toggle.visible ? (
            <SettingsSwitch
              mixed={toggle.value === null}
              checked={toggle.value ?? false}
              disabled={toggle.disabled}
              onCheckedChange={(checked) => void skills.request(checked ? "Install" : "Uninstall")}
              aria-label={title}
            />
          ) : null}
        </>
      }
    />
  );
}

export function CommitteeAndAdvisorRow() {
  const { scope, environments, connectedEnvironments } = useSettingsScope();
  if (scope.kind === "project" || scope.kind === "checkout" || connectedEnvironments.length === 0)
    return null;
  return (
    <SelectedEnvironmentSkills
      key={connectedEnvironments
        .map((environment) => environment.environmentId)
        .sort()
        .join(",")}
      environments={connectedEnvironments}
      offline={environments.filter(
        (environment) =>
          !connectedEnvironments.some(
            (connected) => connected.environmentId === environment.environmentId,
          ),
      )}
    />
  );
}
