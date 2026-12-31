import type { OrchestrationSkillsEnvironment } from "@supaterm/client-runtime/orchestrationSkills";
import { useGT } from "gt-react-native";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { RowActions } from "../../../components/ui/RowActions";
import { serverEnvironment } from "../../../state/server";
import { useOrchestrationSkills } from "../../../state/useOrchestrationSkills";

export function CommitteeAndAdvisorRow({
  environments,
}: {
  environments: readonly OrchestrationSkillsEnvironment[];
}) {
  const gt = useGT();
  const skills = useOrchestrationSkills(environments, serverEnvironment);
  const label = gt`Committee and advisor`;
  const actions = [
    ...(skills.canInstall
      ? [
          {
            id: "install",
            label: gt({ context: "verb, installs the skills" })`Install`,
            primary: true,
            onPress: () => void skills.request("Install"),
          },
        ]
      : []),
    ...(skills.error
      ? [
          {
            id: "retry",
            label: gt`Retry`,
            primary: !skills.canInstall,
            onPress: () => void skills.request("Status"),
          },
        ]
      : []),
    ...(skills.canUninstall
      ? [
          {
            id: "uninstall",
            label: gt({ context: "verb, removes the skills" })`Uninstall`,
            destructive: true,
            onPress: () => void skills.request("Uninstall"),
          },
        ]
      : []),
  ];
  return (
    <ListRowLayout
      label={label}
      description={[
        gt`Skills that let your agents ask other agents for a second opinion or a plan.`,
        ...skills.notices,
      ].join("\n")}
      detail={
        skills.pending === null && skills.installed && !skills.canUninstall
          ? gt`Installed`
          : undefined
      }
      accessory={
        skills.pending === null ? (
          <RowActions name={label} actions={actions} />
        ) : (
          <AppActivityIndicator colorClassName="accent-icon" />
        )
      }
    />
  );
}
