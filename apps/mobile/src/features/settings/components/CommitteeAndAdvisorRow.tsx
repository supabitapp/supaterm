import {
  ORCHESTRATION_SKILLS_DOCS_URL,
  orchestrationSkillsDescription,
  orchestrationSkillsSwitch,
  type OrchestrationSkillsEnvironment,
} from "@supaterm/client-runtime/orchestrationSkills";
import { useGT, useMessages } from "gt-react-native";
import { Pressable } from "react-native";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListRowSeparator } from "../../../components/ui/ListSection";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { WORD_JOINER } from "../../../lib/typography";
import { serverEnvironment } from "../../../state/server";
import { useOrchestrationSkills } from "../../../state/useOrchestrationSkills";

export function CommitteeAndAdvisorRow({
  environments,
}: {
  environments: readonly OrchestrationSkillsEnvironment[];
}) {
  const gt = useGT();
  const m = useMessages();
  const skills = useOrchestrationSkills(environments, serverEnvironment);
  const toggle = orchestrationSkillsSwitch(skills);
  const row = {
    descriptionBelow: true,
    label: gt`Committee and advisor`,
    description: [
      m(
        orchestrationSkillsDescription(
          `/supaterm-${WORD_JOINER}commitee`,
          `/supaterm-${WORD_JOINER}advisor`,
        ),
      ),
      ...skills.notices,
    ].join("\n"),
    meta: (
      <Pressable
        accessibilityRole="link"
        hitSlop={12}
        className="self-start active:opacity-60"
        onPress={() => void tryOpenExternalUrl(ORCHESTRATION_SKILLS_DOCS_URL)}
      >
        <AppText textRole="footnote" className="text-primary-text underline">
          {gt`Learn more`}
        </AppText>
      </Pressable>
    ),
  };
  return (
    <>
      {toggle.visible ? (
        <ListToggleRow
          {...row}
          value={toggle.value}
          disabled={toggle.disabled}
          onValueChange={(value) => void skills.request(value ? "Install" : "Uninstall")}
        />
      ) : (
        <ListRowLayout
          {...row}
          accessory={
            skills.pending === "Status" ? (
              <AppActivityIndicator colorClassName="accent-icon" />
            ) : undefined
          }
        />
      )}
      {skills.pending === null && toggle.value === null ? (
        <>
          <ListRowSeparator />
          <ListActionRow
            label={gt({ context: "verb, turns a setting off" })`Turn off`}
            onPress={() => void skills.request("Uninstall")}
          />
        </>
      ) : null}
      {skills.pending === null && skills.error ? (
        <>
          <ListRowSeparator />
          <ListActionRow label={gt`Retry`} onPress={() => void skills.request("Status")} />
        </>
      ) : null}
    </>
  );
}
