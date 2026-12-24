import { View } from "react-native";
import type { ReactNode } from "react";

import { cn } from "../../lib/cn";
import { AppText as Text } from "./AppText";
import { Button } from "./Button";

export function EmptyState(props: {
  readonly title: string;
  readonly detail: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly action?: ReactNode;
  readonly variant?: "card" | "plain";
  readonly fill?: boolean;
  readonly detailRole?: "alert" | undefined;
}) {
  if (props.variant === "plain") {
    const content = (
      <View className={cn("items-center py-8", props.fill ? "max-w-md px-2" : "px-8")}>
        <Text textRole="title" className="text-center font-supaterm-bold text-foreground">
          {props.title}
        </Text>
        <Text
          selectable
          accessibilityRole={props.detailRole}
          accessibilityLiveRegion={props.detailRole ? "polite" : undefined}
          textRole="body"
          className="mt-2 text-center font-sans leading-normal text-foreground-muted"
        >
          {props.detail}
        </Text>
        {props.action ? (
          <View className="mt-5">{props.action}</View>
        ) : props.actionLabel && props.onAction ? (
          <View className="mt-5">
            <Button tone="primary" label={props.actionLabel} onPress={props.onAction} />
          </View>
        ) : null}
      </View>
    );
    return props.fill ? (
      <View className="flex-1 items-center justify-center px-6">{content}</View>
    ) : (
      content
    );
  }

  return (
    <View className="rounded-[22px] border border-border bg-card p-5">
      <Text textRole="headline" className="font-supaterm-bold text-foreground">
        {props.title}
      </Text>
      <Text textRole="footnote" className="mt-2 font-sans leading-relaxed text-foreground-muted">
        {props.detail}
      </Text>
      {props.action ? (
        <View className="mt-4 self-start">{props.action}</View>
      ) : props.actionLabel && props.onAction ? (
        <View className="mt-4 self-start">
          <Button tone="primary" label={props.actionLabel} onPress={props.onAction} />
        </View>
      ) : null}
    </View>
  );
}
