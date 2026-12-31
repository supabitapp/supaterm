import { useGT } from "gt-react-native";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import type { EnvironmentQueryView } from "../../state/query";

export function PullRequestTabMessage({
  icon,
  title,
  error,
  retry,
}: {
  readonly icon: AppSymbolName;
  readonly title: string;
  readonly error?: string;
  readonly retry?: Pick<EnvironmentQueryView<unknown>, "refresh" | "isPending"> | undefined;
}) {
  const gt = useGT();
  return (
    <View className="items-center gap-2 px-5 py-8">
      <SymbolView
        name={error ? "exclamationmark.circle" : icon}
        size={24}
        tintColorClassName={error ? "accent-danger-foreground" : "accent-icon-muted"}
      />
      <Text className="text-center text-sm font-supaterm-medium">{title}</Text>
      {error ? (
        <Text
          selectable
          accessibilityRole="alert"
          className="text-center text-xs text-foreground-muted"
        >
          {error}
        </Text>
      ) : null}
      {retry ? (
        <View className="pt-2">
          <Button
            label={gt`Retry`}
            tone="secondary"
            onPress={retry.refresh}
            loading={retry.isPending}
          />
        </View>
      ) : null}
    </View>
  );
}

export function PullRequestTabLoading({ label }: { readonly label: string }) {
  return (
    <View accessible accessibilityLabel={label} accessibilityState={{ busy: true }}>
      {(["65%", "45%", "55%"] as const).map((width) => (
        <View key={width} className="flex-row items-center gap-3 py-3.5">
          <View className="size-8 rounded-full bg-subtle-strong" />
          <View className="flex-1 gap-2">
            <View className="h-3 rounded bg-subtle-strong" style={{ width }} />
            <View className="h-2.5 w-1/3 rounded bg-subtle-strong" />
          </View>
        </View>
      ))}
    </View>
  );
}
