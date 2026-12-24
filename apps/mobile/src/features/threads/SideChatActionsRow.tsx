import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import type { EnvironmentThreadShell } from "@supaterm/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@supaterm/client-runtime/state/runtime";
import {
  resolveLatestMergeBackRun,
  sideChatBringBackBlockedReason,
} from "@supaterm/client-runtime/state/thread-workflows";
import { AuthOrchestrationOperateScope } from "@supaterm/contracts/auth";
import type { ThreadId } from "@supaterm/contracts/baseSchemas";
import { T, useGT, Var, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { cn } from "../../lib/cn";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { clearComposerDraft } from "../../state/use-composer-drafts";

const CHIP_TONES = {
  primary: { chip: "bg-primary", label: "text-primary-foreground" },
  neutral: { chip: "bg-subtle", label: "text-foreground" },
  destructive: { chip: "bg-subtle", label: "text-danger-foreground" },
} as const;

function ActionChip(props: {
  readonly label: string;
  readonly hint?: string;
  readonly tone: keyof typeof CHIP_TONES;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const tone = CHIP_TONES[props.tone];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityHint={props.hint}
      accessibilityState={{ disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "min-h-[44px] justify-center",
        props.disabled ? "opacity-50" : "active:opacity-70",
      )}
    >
      <View className={cn("rounded-full px-3 py-1", tone.chip)}>
        <Text className={cn("text-xs font-supaterm-medium", tone.label)} numberOfLines={1}>
          {props.label}
        </Text>
      </View>
    </Pressable>
  );
}

/** Bring back, Promote and Delete for a side chat, above its composer. */
export function SideChatActionsRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly parentThreadId: ThreadId;
}) {
  const messages = useMessages();
  const { thread, parentThreadId } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const parent = useQuietThreadShell(scopeThreadRef(thread.environmentId, parentThreadId));
  const mergeRun = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(thread.environmentId, thread.id)),
    (detail) => (detail ? resolveLatestMergeBackRun(detail.projection) : null),
  );
  const canOperate = useEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
  const mergeBack = useAtomCommand(threadEnvironment.mergeBack, { reportFailure: false });
  const promote = useAtomCommand(threadEnvironment.promoteSideChat, { reportFailure: false });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const bringBackBlockedReason = sideChatBringBackBlockedReason(
    {
      canOperate,
      parentRuntime: parent?.runtime,
      mergeRun,
    },
    messages,
  );

  const run = async (
    failureTitle: string,
    action: () => Promise<AtomCommandResult<unknown, unknown>>,
    onSuccess?: () => void,
  ) => {
    if (busy) return;
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (result._tag === "Success") onSuccess?.();
    else if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(
        failureTitle,
        thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
          gt`Try again in a moment.`,
      );
    }
  };

  const bringBack = () => {
    if (bringBackBlockedReason !== null || mergeRun === null) {
      Dialog.alert(gt`Bring back is unavailable`, bringBackBlockedReason ?? "");
      return;
    }
    void run(
      gt`Could not bring back the side chat`,
      () =>
        mergeBack({
          environmentId: thread.environmentId,
          input: { sourceThreadId: thread.id, targetThreadId: parentThreadId, runId: mergeRun.id },
        }),
      () =>
        Dialog.alert(
          gt`Brought back`,
          gt`The main thread gets this side chat with your next message there.`,
        ),
    );
  };

  const confirmDelete = () =>
    Dialog.confirm({
      title: gt`Delete side chat?`,
      message: gt`“${{ title: thread.title }}” will be permanently deleted.`,
      confirmText: gt({ context: "verb, deletes the side chat" })`Delete`,
      destructive: true,
      onConfirm: () => {
        void run(
          gt`Could not delete the side chat`,
          () =>
            deleteThread({ environmentId: thread.environmentId, input: { threadId: thread.id } }),
          () => {
            clearComposerDraft(scopedThreadKey(thread.environmentId, thread.id));
            navigation.goBack();
          },
        );
      },
    });

  return (
    <View className="flex-row items-center gap-2 pl-4 pr-4">
      <SymbolView
        name="bubble.left.and.bubble.right"
        size={12}
        tintColorClassName="accent-foreground-muted"
      />
      <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
        {parent ? (
          <T>
            Side chat of <Var>{parent.title}</Var>
          </T>
        ) : (
          <T>Side chat of its main thread</T>
        )}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="shrink grow-0"
        contentContainerClassName="flex-row items-center gap-2"
      >
        <ActionChip
          tone="primary"
          label={gt`Bring back`}
          hint={gt`Passes context from this side chat to the main thread's next message.`}
          disabled={!canOperate || busy}
          onPress={bringBack}
        />
        <ActionChip
          tone="neutral"
          label={gt({ context: "verb, turns the side chat into a full thread" })`Promote`}
          hint={gt`Makes this a full thread that shows in lists and can be forked.`}
          disabled={!canOperate || busy}
          onPress={() =>
            void run(gt`Could not promote the side chat`, () =>
              promote({ environmentId: thread.environmentId, input: { threadId: thread.id } }),
            )
          }
        />
        <View className="h-4 w-px bg-border" />
        <ActionChip
          tone="destructive"
          label={gt({ context: "verb, deletes the side chat" })`Delete`}
          disabled={!canOperate || busy}
          onPress={confirmDelete}
        />
      </ScrollView>
    </View>
  );
}
