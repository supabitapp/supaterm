import { addMessageReference } from "../../state/messageReference";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { resolvePendingThreadRequest } from "@supaterm/client-runtime/state/thread-row-status";
import type { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { Platform, Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { useSideChats } from "../../state/entities";
import { useThreadListActions } from "../home/useThreadListActions";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { T, useGT } from "gt-react-native";

export function ThreadSideChatsRow(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const sideChats = useSideChats({ environmentId: props.environmentId, threadId: props.threadId });
  const openLinkedThread = useOpenLinkedThread();
  const { confirmDeleteThread } = useThreadListActions();
  if (sideChats.length === 0) return null;
  return (
    <View
      className={cn(
        "flex-row items-center gap-2 py-2 pl-4",
        Platform.OS === "android" ? "bg-thread-canvas" : "bg-screen",
      )}
    >
      <SymbolView
        name="bubble.left.and.bubble.right"
        size={12}
        tintColorClassName="accent-foreground-muted"
      />
      <Text className="text-xs text-foreground-muted">
        <T>Side chats</T>
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} className="flex-1">
        <View className="flex-row gap-1 pr-4">
          {sideChats.map((sideChat) => {
            const needs = resolvePendingThreadRequest(sideChat);
            const add = () =>
              addMessageReference(scopedThreadKey(props.environmentId, props.threadId), {
                type: "thread",
                ref: { environmentId: props.environmentId, threadId: sideChat.id },
                title: sideChat.title,
              });
            return (
              <Menu
                key={sideChat.id}
                shouldOpenOnLongPress
                title={sideChat.title}
                actions={[
                  { id: "add-to-message", title: gt`Add to message`, image: "plus.bubble" },
                  {
                    id: "delete",
                    title: gt`Delete side chat`,
                    image: "trash",
                    attributes: { destructive: true },
                  },
                ]}
                onPressAction={({ nativeEvent }) => {
                  if (nativeEvent.event === "add-to-message") add();
                  if (nativeEvent.event === "delete") confirmDeleteThread(sideChat);
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    needs === "approval"
                      ? gt`Open side chat ${{ title: sideChat.title }}, needs approval`
                      : needs === "input"
                        ? gt`Open side chat ${{ title: sideChat.title }}, needs input`
                        : gt`Open side chat ${{ title: sideChat.title }}`
                  }
                  className="max-w-48 flex-row items-center gap-1.5 rounded-full bg-subtle px-2.5 py-1"
                  accessibilityActions={[
                    { name: "add-to-message", label: gt`Add to message` },
                    { name: "delete", label: gt`Delete side chat` },
                  ]}
                  onAccessibilityAction={(event) => {
                    if (event.nativeEvent.actionName === "add-to-message") add();
                    if (event.nativeEvent.actionName === "delete") confirmDeleteThread(sideChat);
                  }}
                  onPress={() =>
                    openLinkedThread({ environmentId: props.environmentId, threadId: sideChat.id })
                  }
                >
                  {needs === null ? null : (
                    <View
                      className={cn(
                        "h-1.5 w-1.5 shrink-0 rounded-full",
                        needs === "approval"
                          ? "bg-warning-foreground"
                          : "bg-adaptive-indigo-600-300",
                      )}
                    />
                  )}
                  <Text className="shrink text-xs text-foreground" numberOfLines={1}>
                    {sideChat.title}
                  </Text>
                </Pressable>
              </Menu>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}
