import type { ComposerModelItem } from "@supaterm/client-runtime/composerModelMentions";
import type { ComposerEnvironmentItem } from "@supaterm/client-runtime/composerThreadItems";
import {
  resolveProviderSkillSourceKind,
  type ProviderSkillSourceKind,
} from "@supaterm/client-runtime/providerSkills";
import type {
  PullRequestContextMetadata,
  ThreadContextRecord,
} from "@supaterm/contracts/composerContext";
import type { ServerProviderSkill, ServerProviderSlashCommand } from "@supaterm/contracts/server";
import type { EnvironmentProject } from "@supaterm/client-runtime/state/models";
import type { ComposerTriggerKind } from "@supaterm/shared/composerTrigger";
import { formatProviderSkillDisplayName } from "@supaterm/shared/inlineSkills";
import { LegendList } from "@legendapp/list/react-native";
import { memo } from "react";
import { Pressable, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";
import Animated, { useAnimatedStyle, type DerivedValue } from "react-native-reanimated";

import { COMMAND_ROW_HEIGHT } from "./composerLayout";
import { ProviderIcon } from "../../components/ProviderIcon";
import { PROVIDER_CHIP_ICONS } from "../../lib/providerChipIcons.generated";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { usePreventHeaderMinimization } from "../../components/ui/useBarInset";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { ProjectFavicon } from "../../components/ProjectFavicon";
import { useProjectIconFallbacks } from "./projectIconFallbacks";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";
import { msg, useMessages, type M } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

const MAX_LIST_HEIGHT = 180;
// Mounting every row only gets slow well past this; below it, plain rows cost less than a list.
const MAX_PLAIN_ROWS = 50;
const ESTIMATED_ROW_HEIGHT = 42;

export type ComposerCommandItem =
  | {
      readonly id: string;
      readonly type: "pull-request";
      readonly pullRequest: PullRequestContextMetadata;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "path";
      readonly path: string;
      readonly kind: "file" | "directory";
      readonly project?: EnvironmentProject;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "thread";
      readonly record: ThreadContextRecord;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "slash-command";
      readonly command: string;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "provider-slash-command";
      readonly command: ServerProviderSlashCommand;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "skill";
      readonly skill: ServerProviderSkill;
      readonly label: string;
      readonly description: string;
    }
  | ComposerEnvironmentItem
  | ComposerModelItem;

interface ComposerCommandPopoverProps {
  readonly maxHeight: DerivedValue<number>;
  readonly items: ReadonlyArray<ComposerCommandItem>;
  readonly triggerKind: ComposerTriggerKind | null;
  readonly isLoading: boolean;
  readonly error?: string | null;
  readonly onSelect: (item: ComposerCommandItem) => void;
}

const SKILL_SOURCE_SYMBOL_BY_KIND: Record<ProviderSkillSourceKind, AppSymbolName> = {
  app: "square.grid.2x2",
  repo: "folder",
  project: "folder",
  personal: "person.crop.circle",
  system: "gearshape",
  other: "cube",
};

function itemIcon(item: ComposerCommandItem, m: M): AppSymbolName | null {
  switch (item.type) {
    case "pull-request":
      return pullRequestStatus(item.pullRequest, m).icon;
    case "slash-command":
    case "provider-slash-command":
      return "terminal";
    case "skill":
      return SKILL_SOURCE_SYMBOL_BY_KIND[resolveProviderSkillSourceKind(item.skill)];
    case "path":
      return null;
    case "thread":
      return "text.bubble";
    case "environment":
      return ENVIRONMENT_MACHINE_SYMBOLS[item.machine];
    case "model":
      return "cpu";
  }
}

function groupLabel(
  triggerKind: ComposerTriggerKind | null,
  items: ReadonlyArray<ComposerCommandItem>,
  resolve: MessageResolver,
): string | null {
  switch (triggerKind) {
    case "pull-request":
      return resolve(msg("Pull requests"));
    case "slash-command":
      return resolve(msg("Commands"));
    case "skill":
    case "slash-skill":
      return items[0]?.type === "slash-command" ? resolve(msg("Commands")) : resolve(msg("Skills"));
    case "path":
      return items.every((item) => item.type === "path")
        ? resolve(msg("Files"))
        : resolve(msg("Mentions"));
    default:
      return null;
  }
}

function emptyText(
  triggerKind: ComposerTriggerKind | null,
  isLoading: boolean,
  resolve: MessageResolver,
): string {
  if (isLoading) {
    return triggerKind === "path" ? resolve(msg("Searching files…")) : resolve(msg("Loading…"));
  }
  switch (triggerKind) {
    case "pull-request":
      return resolve(msg("No matching pull requests."));
    case "path":
      return resolve(msg("No matching files or folders."));
    case "skill":
    case "slash-skill":
      return resolve(msg("No skills found."));
    case "slash-command":
      return resolve(msg("No matching commands."));
    default:
      return resolve(msg("No results."));
  }
}

function MentionedProjectIcon(props: { readonly project: EnvironmentProject }) {
  const { project } = props;
  return (
    <ProjectFavicon
      environmentId={project.environmentId}
      projectTitle={project.title}
      workspaceRoot={project.workspaceRoot}
      faviconPath={project.faviconPath ?? null}
      projectIcon={project.projectIcon ?? null}
      fallbackProjects={useProjectIconFallbacks(project)}
      size={16}
    />
  );
}

const CommandRow = memo(function CommandRow(props: {
  readonly item: ComposerCommandItem;
  readonly onPress: () => void;
  readonly isLast: boolean;
  readonly isCommandMenuSkill: boolean;
}) {
  const messages = useMessages();
  const iconName = itemIcon(props.item, messages);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className="flex-row items-center gap-2.5 border-border px-3.5 py-2 active:opacity-60"
      style={{
        minHeight: COMMAND_ROW_HEIGHT,
        borderBottomWidth: props.isLast ? 0 : StyleSheet.hairlineWidth,
      }}
    >
      {props.item.type === "path" && props.item.project ? (
        <MentionedProjectIcon project={props.item.project} />
      ) : props.item.type === "path" ? (
        <PierreEntryIcon path={props.item.path} kind={props.item.kind} size={16} />
      ) : props.item.type === "model" &&
        Object.hasOwn(PROVIDER_CHIP_ICONS, props.item.record.driver) ? (
        <ProviderIcon provider={props.item.record.driver} size={16} />
      ) : iconName ? (
        <SymbolView
          name={iconName}
          size={14}
          tintColorClassName={
            props.item.type === "pull-request"
              ? pullRequestStatus(props.item.pullRequest, messages).tint
              : "accent-icon-subtle"
          }
          type="monochrome"
        />
      ) : null}
      <Text
        className="min-w-0 max-w-[70%] shrink text-base font-supaterm-medium text-foreground"
        numberOfLines={1}
      >
        {props.isCommandMenuSkill && props.item.type === "skill" ? (
          <>
            <Text className="text-foreground-muted">skill:</Text>
            {formatProviderSkillDisplayName(props.item.skill)}
          </>
        ) : (
          props.item.label
        )}
      </Text>
      {props.item.description ? (
        <Text
          className="min-w-0 flex-1 text-xs text-foreground-muted"
          numberOfLines={1}
          ellipsizeMode={props.item.type === "path" ? "head" : "tail"}
        >
          {props.item.description}
        </Text>
      ) : null}
    </Pressable>
  );
});

const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);
const LIST_MAX_HEIGHT = 6 * COMMAND_ROW_HEIGHT;
const MENU_HEIGHT_WITH_HEADING = 4 * COMMAND_ROW_HEIGHT + 30;

export const ComposerCommandPopover = memo(function ComposerCommandPopover(
  props: ComposerCommandPopoverProps,
) {
  const m = useMessages();
  // UIKit can treat the results as the screen's main scroll view and resize the menu mid-swipe.
  usePreventHeaderMinimization();
  const label = groupLabel(props.triggerKind, props.items, m);
  const { maxHeight } = props;
  const menuStyle = useAnimatedStyle(() => ({ maxHeight: maxHeight.value }));
  const headingStyle = useAnimatedStyle<ViewStyle>(() => ({
    display: maxHeight.value >= MENU_HEIGHT_WITH_HEADING ? "flex" : "none",
  }));
  const renderRow = ({ item, index }: { item: ComposerCommandItem; index: number }) => (
    <CommandRow
      key={item.id}
      item={item}
      onPress={() => props.onSelect(item)}
      isLast={index === props.items.length - 1}
      isCommandMenuSkill={props.triggerKind === "slash-command" && item.type === "skill"}
    />
  );

  return (
    <AnimatedGlassSurface
      glassEffectStyle="clear"
      tintColorClassName="accent-glass-surface"
      style={[{ borderRadius: 16, overflow: "hidden" }, menuStyle]}
    >
      {label ? (
        <Animated.View style={headingStyle} className="px-3.5 pt-2.5 pb-1">
          <Text className="text-3xs font-supaterm-bold tracking-[0.8px] text-foreground-muted">
            {label.toUpperCase()}
          </Text>
        </Animated.View>
      ) : null}
      {props.items.length > MAX_PLAIN_ROWS ? (
        // oxlint-disable-next-line supaterm/require-registered-list-scroll -- Floats above the composer, outside the screen's own scroll view.
        <LegendList
          data={props.items}
          keyExtractor={(item) => item.id}
          renderItem={renderRow}
          extraData={renderRow}
          estimatedItemSize={ESTIMATED_ROW_HEIGHT}
          estimatedListSize={{ height: MAX_LIST_HEIGHT, width: 0 }}
          showImmediately
          recycleItems={false}
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}
          style={{ height: MAX_LIST_HEIGHT, flexGrow: 0, flexShrink: 1 }}
        />
      ) : props.items.length > 0 ? (
        <ScrollView
          style={{ maxHeight: LIST_MAX_HEIGHT }}
          keyboardShouldPersistTaps="always"
          nestedScrollEnabled
        >
          {props.items.map((item, index) => renderRow({ item, index }))}
        </ScrollView>
      ) : (
        <View className="px-3.5 py-2.5">
          <Text className="text-xs text-foreground-tertiary">
            {props.error ?? emptyText(props.triggerKind, props.isLoading, m)}
          </Text>
        </View>
      )}
    </AnimatedGlassSurface>
  );
});
