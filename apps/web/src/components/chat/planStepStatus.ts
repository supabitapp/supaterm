import type { OrchestrationV2PlanStep } from "@supaterm/contracts/orchestrationV2";
import { CheckIcon, CircleDotIcon, CircleIcon, type IconComponent } from "@supaterm/icons";
import { msg, type Msg } from "gt-react";

export const PLAN_STEP_STATUS_LABEL = {
  pending: msg({ context: "task step that has not started" })`Pending`,
  running: msg("Running"),
  completed: msg("Completed"),
} satisfies Record<OrchestrationV2PlanStep["status"], string | Msg>;

export const PLAN_STEP_STATUS_ICON = {
  pending: CircleIcon,
  running: CircleDotIcon,
  completed: CheckIcon,
} satisfies Record<OrchestrationV2PlanStep["status"], IconComponent>;
