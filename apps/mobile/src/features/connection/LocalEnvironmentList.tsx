import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { T } from "gt-react-native";
import type { ComponentProps } from "react";
import { View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRowSeparator, ListSection } from "../../components/ui/ListSection";
import { ConnectionEnvironmentRow } from "./ConnectionEnvironmentRow";

type EnvironmentRowProps = ComponentProps<typeof ConnectionEnvironmentRow>;

export function LocalEnvironmentList({
  title,
  environments,
  expandedId,
  onToggle,
  draftUrls,
  ...rowActions
}: Pick<
  EnvironmentRowProps,
  | "onDraftUrlChange"
  | "onReconnect"
  | "onRemove"
  | "onSetEnabled"
  | "onSetPinned"
  | "onUpdate"
  | "opensDetails"
> & {
  readonly title?: string;
  readonly environments: ReadonlyArray<EnvironmentRowProps["environment"]>;
  readonly expandedId: EnvironmentId | null;
  readonly onToggle: (environmentId: EnvironmentId) => void;
  readonly draftUrls?: Readonly<Partial<Record<EnvironmentId, string>>>;
}) {
  return (
    <ListSection variant="compact" title={title}>
      {environments.map((environment, index) => (
        <Animated.View
          key={environment.environmentId}
          collapsable={false}
          entering={FadeIn.duration(140)}
          exiting={FadeOut.duration(120)}
        >
          {index > 0 ? <ListRowSeparator hasLeading /> : null}
          <ConnectionEnvironmentRow
            environment={environment}
            expanded={expandedId === environment.environmentId}
            draftUrl={draftUrls?.[environment.environmentId]}
            onToggle={() => onToggle(environment.environmentId)}
            {...rowActions}
          />
        </Animated.View>
      ))}
      {environments.length === 0 ? (
        <View className="items-center gap-3 px-6 py-8">
          <View className="h-12 w-12 items-center justify-center rounded-[16px] bg-subtle">
            <SymbolView
              name="point.3.connected.trianglepath.dotted"
              size={20}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </View>
          <Text className="text-center text-sm leading-normal text-foreground-muted">
            <T>No environments connected yet.</T>
            {"\n"}
            <T>
              Tap <Text className="font-supaterm-bold text-foreground">+</Text> to add one.
            </T>
          </Text>
        </View>
      ) : null}
    </ListSection>
  );
}
