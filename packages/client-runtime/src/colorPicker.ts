import { ProjectIconColor } from "@supaterm/contracts/project";

import { groupIconColorLabels } from "./threadGroupEditor.ts";

export { canBecomeHexColor, shortHexColor, typedHexColor } from "./hexColor.ts";

export const PROJECT_ICON_COLORS: Record<ProjectIconColor, string> = {
  gray: "#6b7280",
  red: "#ef4444",
  orange: "#f97316",
  amber: "#f59e0b",
  yellow: "#eab308",
  lime: "#84cc16",
  green: "#22c55e",
  emerald: "#10b981",
  teal: "#14b8a6",
  cyan: "#06b6d4",
  sky: "#0ea5e9",
  blue: "#3b82f6",
  indigo: "#6366f1",
  violet: "#8b5cf6",
  purple: "#a855f7",
  fuchsia: "#d946ef",
  pink: "#ec4899",
  rose: "#f43f5e",
};

const PER_ROW = 6;
const SWATCHES = ProjectIconColor.literals.map((name) => ({
  color: PROJECT_ICON_COLORS[name],
  label: groupIconColorLabels[name],
}));

/** The colors to offer where the system has no color picker. */
export const COLOR_SWATCH_ROWS = Array.from(
  { length: Math.ceil(SWATCHES.length / PER_ROW) },
  (_, row) => SWATCHES.slice(row * PER_ROW, (row + 1) * PER_ROW),
);
