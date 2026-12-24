import type { OrchestrationSkillsEnvironment } from "@supaterm/client-runtime/orchestrationSkills";
import { useOrchestrationSkills } from "../../../state/useOrchestrationSkills";
import { serverEnvironment } from "../../../state/server";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { WORD_JOINER } from "../../../lib/typography";
import { SettingsSection } from "./SettingsSection";
import { useGT } from "gt-react-native";

export function OrchestrationSkillsSection({
  environments,
}: {
  environments: readonly OrchestrationSkillsEnvironment[];
}) {
  const gt = useGT();
  const skills = useOrchestrationSkills(environments, serverEnvironment);
  const busy = skills.pending !== null;
  return (
    <SettingsSection
      title={gt`Orchestration skills`}
      footer={skills.notices.join("\n")}
      separated
      separatorInset="text"
    >
      <ListActionRow
        icon="arrow.down.circle"
        label={
          skills.installed
            ? gt`Installed`
            : skills.pending === "Install"
              ? gt`Installing…`
              : gt({ context: "verb, installs the skills" })`Install`
        }
        description={gt`Install ${{ commitee: `supaterm-${WORD_JOINER}commitee` }} and ${{ advisor: `supaterm-${WORD_JOINER}advisor` }} skills.`}
        loading={skills.pending === "Install"}
        disabled={busy || !skills.canInstall}
        onPress={() => void skills.request("Install")}
      />
      {skills.error ? (
        <ListActionRow
          icon="arrow.clockwise"
          label={gt`Retry`}
          description={gt`Retry the selected environments.`}
          disabled={busy}
          onPress={() => void skills.request("Status")}
        />
      ) : null}
      {skills.canUninstall ? (
        <ListActionRow
          icon="trash"
          tone="danger"
          label={
            skills.pending === "Uninstall"
              ? gt`Uninstalling…`
              : gt({ context: "verb, removes the skills" })`Uninstall`
          }
          loading={skills.pending === "Uninstall"}
          disabled={busy}
          onPress={() => void skills.request("Uninstall")}
        />
      ) : null}
    </SettingsSection>
  );
}
