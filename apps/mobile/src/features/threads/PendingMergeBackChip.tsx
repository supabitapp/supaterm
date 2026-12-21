import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  pendingMergeBackMessage,
  resolvePendingMergeBackSourceId,
} from "@supaterm/client-runtime/state/thread-workflows";
import type { ScopedThreadRef } from "@supaterm/contracts";
import { useMessages } from "gt-react-native";
import { Pressable } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { contextChipAccent, contextChipPresentation } from "../../lib/composerChipPresentation";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { useQuietThreadShellSelector } from "../../state/entities";
import { environmentThreadDetails } from "../../state/threads";

export function PendingMergeBackChip({
  threadRef,
  compact,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly compact: boolean;
}) {
  const m = useMessages();
  const sourceId = useAtomValue(environmentThreadDetails.quietThreadAtom(threadRef), (detail) =>
    resolvePendingMergeBackSourceId(detail?.projection ?? null),
  );
  const source = sourceId === null ? null : scopeThreadRef(threadRef.environmentId, sourceId);
  const title = useQuietThreadShellSelector(source, (shell) => shell?.title ?? null);
  const open = useOpenLinkedThread();
  const { themeVariables: theme } = useAppearancePreferences();
  if (source === null) return null;
  const foreground = theme["--color-foreground"];
  const color =
    contextChipAccent(contextChipPresentation("thread").accent, theme, foreground) ?? foreground;
  const hint = pendingMergeBackMessage(title, m);
  return (
    <Pressable
      accessibilityLabel={hint}
      accessibilityLiveRegion="polite"
      accessibilityRole={title ? "button" : "text"}
      disabled={!title}
      onPress={() => open(source)}
      hitSlop={6}
      className="max-w-full flex-row items-center gap-1 self-start rounded-lg border px-2 py-1 active:opacity-70"
      style={{
        marginTop: compact ? 8 : 0,
        marginBottom: compact ? 0 : 4,
        borderColor: themeColorWithAlpha(color, 0.34),
        backgroundColor: themeColorWithAlpha(color, 0.11),
      }}
    >
      <SymbolView name="bubble.left.and.bubble.right" size={14} tintColor={color} />
      <AppText numberOfLines={1} className="shrink text-xs font-supaterm-medium" style={{ color }}>
        {title || hint}
      </AppText>
    </Pressable>
  );
}
