import type { EnvironmentId, TerminalSummary } from "@supaterm/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { terminalEnvironment } from "../../state/terminal";
import { useAtomCommand } from "../../state/use-atom-command";

/** Who may type in a terminal the thread's agent uses, and the way to hand it over. */
export function TerminalAgentBanner(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: string;
  readonly terminalId: string;
  readonly summary: TerminalSummary | null;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const setAgentControl = useAtomCommand(
    terminalEnvironment.setAgentControl,
    "terminal agent control",
  );
  const access = props.summary?.agentAccess;
  if (access === undefined && props.summary?.openedByAgent !== true) return null;
  const agentControls = access === "control";
  return (
    <View className="flex-row items-center gap-2 border-b border-border bg-card-alt px-3 py-1.5">
      <Text className="min-w-0 flex-1 text-xs text-muted-foreground" numberOfLines={2}>
        {agentControls
          ? gt`The agent is typing here. Type to take over.`
          : props.summary?.awaitingUser === true
            ? gt`The agent handed this terminal to you. Type here, then give control back.`
            : gt`You have control. The agent can still read this terminal.`}
      </Text>
      <Button
        size="compact"
        tone="text"
        disabled={!props.canOperate}
        label={agentControls ? gt`Take control` : gt`Give agent control`}
        onPress={() =>
          void setAgentControl({
            environmentId: props.environmentId,
            input: {
              threadId: props.threadId,
              terminalId: props.terminalId,
              agentControl: !agentControls,
            },
          })
        }
      />
    </View>
  );
}
