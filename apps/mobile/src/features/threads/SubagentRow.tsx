import { scopeProjectRef, scopeThreadRef } from "@supaterm/client-runtime/environment";
import { resolveSubagentMetadata } from "@supaterm/client-runtime/state/subagent-display";
import { formatSubagentEffort } from "@supaterm/client-runtime/state/thread-execution";
import type { EnvironmentId, OrchestrationV2Subagent } from "@supaterm/contracts";
import type { ReactNode } from "react";
import { type ColorValue, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { cn } from "../../lib/cn";
import { useEnvironmentServerConfig, useProject, useThreadShell } from "../../state/entities";
import { SUBAGENT_TONE_TEXT_CLASS, SubagentStatusDot } from "./SubagentStatusDot";
import { describeProviderInstance } from "./thread-provider-instance";
import {
  resolveSubagentRowPresentation,
  type SubagentRowPresentation,
} from "./threadAgentsPresentation";
import { msg, T, useMessages, Var } from "gt-react-native";

type SubagentRowSubagent = Pick<
  OrchestrationV2Subagent,
  | "threadId"
  | "childThreadId"
  | "model"
  | "modelSelection"
  | "providerInstanceId"
  | "title"
  | "prompt"
  | "status"
  | "progress"
  | "result"
  | "remoteChild"
> & {
  readonly driver?: OrchestrationV2Subagent["driver"] | undefined;
};

export function SubagentRow(props: {
  readonly environmentId: EnvironmentId;
  readonly subagent: SubagentRowSubagent;
  readonly elapsed: ReactNode;
  /** The task runs in a linked environment this app is connected to. */
  readonly canOpenRemote?: boolean;
}) {
  const messages = useMessages();
  const presentation = resolveSubagentRowPresentation(
    props.subagent,
    props.canOpenRemote,
    messages,
  );
  const detail = presentation.detail;
  return (
    <View className="flex-row gap-3">
      <View className="h-5 justify-center">
        <SubagentStatusDot tone={presentation.tone} placement="sheet" />
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <View className="min-h-5 flex-row items-center gap-2">
          <Text
            numberOfLines={1}
            className="min-w-0 flex-1 font-supaterm-medium text-sm text-foreground"
          >
            {presentation.title}
          </Text>
          {props.elapsed}
          {presentation.canOpenThread ? (
            <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-subtle" />
          ) : null}
        </View>
        <SubagentMetadata
          environmentId={props.environmentId}
          subagent={props.subagent}
          presentation={presentation}
        />
        {detail ? (
          <Text
            numberOfLines={3}
            className={cn(
              "text-xs text-foreground-muted",
              presentation.tone === "failed" && SUBAGENT_TONE_TEXT_CLASS.failed,
            )}
          >
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function SubagentMetadata(props: {
  readonly environmentId: EnvironmentId;
  readonly subagent: SubagentRowSubagent;
  readonly presentation: Pick<SubagentRowPresentation, "statusLabel" | "tone" | "runsOn">;
}) {
  const { presentation } = props;
  return (
    <View className="min-w-0 flex-row items-center gap-1.5">
      <Text
        className={cn(
          "shrink-0 font-supaterm-medium text-xs",
          SUBAGENT_TONE_TEXT_CLASS[presentation.tone],
        )}
      >
        {presentation.statusLabel}
      </Text>
      {presentation.runsOn !== null ? (
        <Text numberOfLines={1} className="shrink text-xs text-foreground-muted">
          <T>
            on <Var>{presentation.runsOn}</Var>
          </T>
        </Text>
      ) : null}
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no"
        className="text-xs text-foreground-muted"
      >
        ·
      </Text>
      <SubagentMetadataSegments environmentId={props.environmentId} subagent={props.subagent} />
    </View>
  );
}

/**
 * The provider instance a subagent runs on. A task in a linked environment runs a provider
 * instance of that environment, and its own driver is only a "remote" label.
 */
export function useSubagentProvider(
  environmentId: EnvironmentId,
  subagent: Pick<SubagentRowSubagent, "providerInstanceId" | "remoteChild" | "driver">,
) {
  const providers =
    useEnvironmentServerConfig(subagent.remoteChild?.environmentId ?? environmentId)?.providers ??
    [];
  const provider = providers.find(
    (candidate) => candidate.instanceId === subagent.providerInstanceId,
  );
  return {
    provider,
    instance: provider ? describeProviderInstance(provider, providers) : null,
    driver: provider?.driver ?? (subagent.remoteChild === undefined ? subagent.driver : undefined),
  };
}

export type SubagentProvider = ReturnType<typeof useSubagentProvider>;

export function SubagentProviderMark(props: {
  readonly provider: SubagentProvider;
  readonly size: number;
  readonly color?: ColorValue;
}) {
  const { provider, instance, driver } = props.provider;
  return instance?.showBadge && provider ? (
    <ProviderInstanceIcon
      provider={provider.driver}
      iconUrl={provider.iconUrl}
      size={props.size}
      displayName={instance.displayName}
      accentColor={provider.accentColor}
      showBadge
      color={props.color}
    />
  ) : driver === undefined ? (
    <SymbolView name="robot" size={props.size - 1} tintColorClassName="accent-icon-muted" />
  ) : (
    <ProviderIcon
      provider={driver}
      iconUrl={provider?.iconUrl}
      size={props.size}
      color={props.color}
    />
  );
}

export function SubagentProviderSegment(props: {
  readonly provider: SubagentProvider;
  readonly labels: ReadonlyArray<string>;
}) {
  const { instance } = props.provider;
  const text = props.labels.join(" · ");
  return (
    <View className="min-w-0 shrink flex-row items-center gap-1.5">
      <SubagentProviderMark provider={props.provider} size={12} />
      <Text
        // The provider icon is unlabeled, so spoken output always names the instance.
        accessibilityLabel={instance ? `${text}, ${instance.displayName}` : text}
        className="min-w-0 shrink text-xs text-foreground-muted"
        numberOfLines={1}
      >
        {instance?.showBadge ? `${text} · ${instance.displayName}` : text}
      </Text>
    </View>
  );
}

/** Provider, model and workspace, as segments of a metadata line the caller lays out. */
export function SubagentMetadataSegments(props: {
  readonly environmentId: EnvironmentId;
  readonly subagent: SubagentRowSubagent;
}) {
  const { environmentId, subagent } = props;
  const messages = useMessages();
  const subagentProvider = useSubagentProvider(environmentId, subagent);
  const { provider } = subagentProvider;
  const parent = useThreadShell(scopeThreadRef(environmentId, subagent.threadId))?.source;
  const child = useThreadShell(
    subagent.childThreadId === null ? null : scopeThreadRef(environmentId, subagent.childThreadId),
  )?.source;
  const parentProject = useProject(
    parent ? scopeProjectRef(environmentId, parent.projectId) : null,
  );
  const childProject = useProject(child ? scopeProjectRef(environmentId, child.projectId) : null);
  const selection = subagent.modelSelection;
  const { modelLabel, modelSlug, workspace } = resolveSubagentMetadata(
    {
      model: subagent.model,
      modelSelection: selection,
      provider,
      parentThread: parent,
      childThread: child,
      parentProject,
      childProject,
    },
    messages,
  );
  const branchLabel = messages(msg({ context: "field label" })`Branch`);
  const effort = formatSubagentEffort({ modelSlug, modelSelection: selection, provider });
  return (
    <>
      <SubagentProviderSegment
        provider={subagentProvider}
        labels={[modelLabel, ...(effort ? [effort] : [])]}
      />
      {workspace.map(({ label, value }) => (
        // Preserve the label against flattening without making it a separate accessibility stop.
        <View
          key={label}
          collapsable={false}
          accessibilityLabel={`${label}: ${value}`}
          className="min-w-0 shrink flex-row items-center gap-1.5"
        >
          <Text className="text-xs text-foreground-muted">·</Text>
          <SymbolView
            name={label === branchLabel ? "arrow.triangle.branch" : "folder"}
            size={11}
            tintColorClassName="accent-icon-muted"
          />
          <Text className="min-w-0 shrink text-xs text-foreground-muted" numberOfLines={1}>
            {value}
          </Text>
        </View>
      ))}
    </>
  );
}
