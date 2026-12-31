import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { ActivityFilter } from "./pullRequestActivityFilter";
import { useGT, plural, part } from "gt-react-native";

export function PullRequestActivityFilters({
  value,
  onChange,
  hiddenCount,
}: {
  readonly value: ActivityFilter;
  readonly onChange: (value: ActivityFilter) => void;
  readonly hiddenCount: number;
}) {
  const gt = useGT();
  const kinds = [
    { id: "all", title: gt`All activity` },
    { id: "comments", title: gt({ context: "activity filter" })`Comments` },
    { id: "commits", title: gt({ context: "activity filter" })`Commits` },
  ] as const;
  const selectedKind = kinds.find((kind) => kind.id === value.kind)?.title;
  return (
    <View className="mb-4 flex-row flex-wrap items-center justify-between gap-x-3 border-b border-border-subtle">
      <Menu
        title={gt`Activity`}
        actions={kinds.map((kind) => ({ ...kind, state: value.kind === kind.id ? "on" : "off" }))}
        onPressAction={({ nativeEvent }) => {
          const kind = kinds.find((item) => item.id === nativeEvent.event);
          if (kind) onChange({ ...value, kind: kind.id });
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Activity type, ${{ kind: selectedKind }}`}
          className="min-h-[44px] flex-row android:min-h-[48px] items-center gap-2 active:opacity-60"
        >
          <Text className="text-sm font-supaterm-semibold">{selectedKind}</Text>
          <SymbolView name="chevron.down" size={12} tintColorClassName="accent-icon-muted" />
        </Pressable>
      </Menu>
      <View className="ml-auto flex-row flex-wrap items-center gap-x-3">
        <Menu
          title={gt`Show in activity`}
          actions={[
            { id: "bots", title: gt`Bot comments`, state: value.bots ? "on" : "off" },
            {
              id: "resolved",
              title: gt`Resolved or dismissed`,
              state: value.resolved ? "on" : "off",
            },
          ]}
          onPressAction={({ nativeEvent: { event } }) => {
            if (event === "bots" || event === "resolved")
              onChange({ ...value, [event]: !value[event] });
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`${plural(
              { count: hiddenCount },
              {
                one: part`Filter activity, ${{ count: hiddenCount }} hidden`,
                other: part`Filter activity, ${{ count: hiddenCount }} hidden`,
              },
            )}`}
            className="min-h-[44px] min-w-[44px] android:min-h-[48px] android:min-w-[48px] flex-row items-center justify-center gap-1.5 active:opacity-60"
          >
            {hiddenCount > 0 ? (
              <Text className="text-xs font-supaterm-medium text-foreground-muted">
                {gt`${plural(
                  { count: hiddenCount },
                  {
                    one: part`${{ count: hiddenCount }} hidden`,
                    other: part`${{ count: hiddenCount }} hidden`,
                  },
                )}`}
              </Text>
            ) : null}
            <SymbolView
              name="line.3.horizontal.decrease"
              size={16}
              tintColorClassName="accent-icon-muted"
            />
          </Pressable>
        </Menu>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={value.newestFirst ? gt`Newest first` : gt`Oldest first`}
          onPress={() => onChange({ ...value, newestFirst: !value.newestFirst })}
          className="min-h-[44px] flex-row android:min-h-[48px] items-center gap-1 active:opacity-60"
        >
          <SymbolView
            name={value.newestFirst ? "arrow.down" : "arrow.up"}
            size={16}
            tintColorClassName="accent-icon-muted"
          />
          <Text className="text-xs font-supaterm-medium text-foreground-muted">
            {value.newestFirst
              ? gt({ context: "sort order" })`Newest`
              : gt({ context: "sort order" })`Oldest`}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
