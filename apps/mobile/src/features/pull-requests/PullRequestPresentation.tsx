import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import type { ChangeRequestTerminology } from "@supaterm/client-runtime/source-control-clients";
import type { PullRequestActor } from "@supaterm/contracts/pullRequest";
import { TriangleAlertFilled } from "@supaterm/icons/nodes";
import { Image } from "expo-image";
import { useGT, select } from "gt-react-native";
import { View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useDiffColorOverrides } from "../diffs/useDiffColorOverrides";
import { EmptyState } from "../../components/ui/EmptyState";
import { NodeIcon } from "../../components/ui/NodeIcon";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";

export function PullRequestReadStatus(props: {
  readonly pending: boolean;
  readonly error: string | null;
  readonly notFoundNumber?: number | undefined;
  readonly terminology: ChangeRequestTerminology;
  readonly onRetry?: () => void;
  readonly onOpenSettings?: () => void;
}) {
  const gt = useGT();
  return props.pending ? (
    <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
  ) : props.notFoundNumber !== undefined ? (
    <EmptyState
      title={gt`${select(
        { term: changeRequestTermKind(props.terminology) },
        { mr: "Merge request", cr: "Change request", other: "Pull request" },
      )} #${{ number: props.notFoundNumber }} not found`}
      detail={gt`It may be an issue rather than a ${select(
        { term: changeRequestTermKind(props.terminology) },
        { mr: "merge request", cr: "change request", other: "pull request" },
      )}, or this account can't see it.`}
      variant="plain"
    />
  ) : props.error ? (
    <EmptyState
      title={gt`Couldn't load this ${select(
        { term: changeRequestTermKind(props.terminology) },
        {
          mr: "merge request",
          cr: "change request",
          other: "pull request",
        },
      )}`}
      detail={props.error}
      detailRole="alert"
      {...(props.onOpenSettings === undefined
        ? props.onRetry
          ? { actionLabel: gt`Retry`, onAction: props.onRetry }
          : {}
        : { actionLabel: gt`Open settings`, onAction: props.onOpenSettings })}
      variant="plain"
    />
  ) : null;
}

export function PullRequestConflictBadge(props: { readonly surfaceClassName: string }) {
  const { color } = useResolveClassNames("text-danger-foreground");
  const { color: backgroundColor } = useResolveClassNames(props.surfaceClassName);
  return (
    <View
      pointerEvents="none"
      className="absolute -right-1 -bottom-1 rounded-sm"
      style={{ backgroundColor }}
    >
      <NodeIcon node={TriangleAlertFilled} size={15} color={color} />
    </View>
  );
}

export function PullRequestAvatar(props: {
  readonly actor: PullRequestActor | null;
  readonly size?: number;
}) {
  const size = props.size ?? 24;
  return props.actor?.avatarUrl ? (
    <Image
      source={{ uri: props.actor.avatarUrl }}
      recyclingKey={props.actor.avatarUrl}
      accessibilityLabel={props.actor.login}
      style={{ width: size, height: size, borderRadius: size / 2 }}
      cachePolicy="memory-disk"
    />
  ) : (
    <View
      className="items-center justify-center rounded-full bg-grouped-card"
      style={{ width: size, height: size }}
    >
      <Text
        allowFontScaling={false}
        className="font-supaterm-medium text-foreground-muted"
        style={{ fontSize: size * 0.45 }}
      >
        {props.actor ? [...props.actor.login][0]?.toUpperCase() : "?"}
      </Text>
    </View>
  );
}

export function PullRequestDiffStats(props: {
  readonly additions: number;
  readonly deletions: number;
  readonly compact?: boolean;
}) {
  const textSize = props.compact ? "text-2xs" : "text-xs";
  const diffColors = useDiffColorOverrides();
  return (
    <View className="shrink-0 flex-row items-center gap-2">
      {!props.compact || props.additions > 0 ? (
        <Text
          className={cn(
            textSize,
            "font-supaterm-medium tabular-nums text-adaptive-emerald-600-400",
          )}
          style={diffColors && { color: diffColors.addText }}
        >
          +{props.additions.toLocaleString()}
        </Text>
      ) : null}
      {!props.compact || props.deletions > 0 ? (
        <Text
          className={cn(textSize, "font-supaterm-medium tabular-nums text-danger-foreground")}
          style={diffColors && { color: diffColors.deleteText }}
        >
          −{props.deletions.toLocaleString()}
        </Text>
      ) : null}
    </View>
  );
}
