import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  pendingMergeBackMessage,
  resolvePendingMergeBackSourceId,
} from "@supaterm/client-runtime/state/thread-workflows";
import type { ScopedThreadRef } from "@supaterm/contracts";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { Notice } from "../../components/ui/Notice";
import { useQuietThreadShellSelector } from "../../state/entities";
import { environmentThreadDetails } from "../../state/threads";

export function PendingMergeBackNotice({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const m = useMessages();
  const sourceId = useAtomValue(environmentThreadDetails.quietThreadAtom(threadRef), (detail) =>
    resolvePendingMergeBackSourceId(detail?.projection ?? null),
  );
  const title = useQuietThreadShellSelector(
    sourceId === null ? null : scopeThreadRef(threadRef.environmentId, sourceId),
    (shell) => shell?.title ?? null,
  );
  if (sourceId === null) return null;
  return (
    <View className="px-4 pb-3">
      <Notice
        message={pendingMergeBackMessage(title, m)}
        icon="bubble.left.and.bubble.right"
        floating
      />
    </View>
  );
}
