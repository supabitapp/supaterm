import type { ThreadRowStatus as ThreadStatus } from "@supaterm/client-runtime/state/thread-row-status";
import { Platform, View } from "react-native";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { selectedThreadRowColors } from "./thread-list-row-appearance";

/** One icon per status, so rows line their statuses up to be scanned. */
const STATUS_GLYPHS: Record<
  ThreadStatus | "woke" | "snoozed",
  { readonly icon: AppSymbolName; readonly tint: string }
> = {
  approval: { icon: "exclamationmark.shield", tint: "accent-warning-foreground" },
  input: { icon: "questionmark.circle", tint: "accent-adaptive-indigo-600-300" },
  action: { icon: "person", tint: "accent-adaptive-indigo-600-300" },
  failed: { icon: "exclamationmark.circle", tint: "accent-danger-foreground" },
  limited: { icon: "exclamationmark.circle", tint: "accent-warning-foreground" },
  working: { icon: "circle.dashed", tint: "accent-foreground-muted" },
  waiting: { icon: "clock", tint: "accent-foreground-muted" },
  connecting: { icon: "icloud.slash", tint: "accent-foreground-muted" },
  reconnecting: { icon: "icloud.slash", tint: "accent-foreground-muted" },
  offline: { icon: "icloud.slash", tint: "accent-foreground-muted" },
  woke: { icon: "bell.badge", tint: "accent-adaptive-sky-600-400" },
  snoozed: { icon: "zzz", tint: "accent-foreground-muted" },
  // A finished run not yet read.
  ready: { icon: "checkmark.circle", tint: "accent-adaptive-emerald-600-400" },
};
// Android's Phosphor glyphs fill about 20 of their 24 units; SF Symbols fill the whole box, so
// Android draws a size up to match them.
export const STATUS_ICON_SIZE = Platform.OS === "android" ? (14 * 24) / 20 : 14;
export function ThreadStatusGlyph(props: {
  readonly status: keyof typeof STATUS_GLYPHS;
  readonly selected?: boolean;
}) {
  const glyph = STATUS_GLYPHS[props.status];
  return (
    <View className="items-center justify-center" style={{ width: STATUS_ICON_SIZE }}>
      <SymbolView
        name={glyph.icon}
        size={STATUS_ICON_SIZE}
        tintColorClassName={props.selected ? selectedThreadRowColors.iconTintClassName : glyph.tint}
        type="monochrome"
      />
    </View>
  );
}
