import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";

export function EnvironmentEmptyState(props: {
  readonly linked?: boolean;
  readonly title: string;
  readonly detail?: string;
  readonly action: string;
  readonly onPress?: () => void;
}) {
  return (
    <View className="items-center gap-5 px-4 py-12">
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="flex-row items-center gap-2"
      >
        <View className="size-14 items-center justify-center rounded-2xl bg-grouped-card">
          <SymbolView
            name={props.linked ? "desktopcomputer" : "iphone"}
            size={26}
            tintColorClassName="accent-foreground"
          />
        </View>
        <View className="h-px w-4 bg-border" />
        <SymbolView name="link" size={18} tintColorClassName="accent-icon-muted" />
        <View className="h-px w-4 bg-border" />
        <View className="size-14 items-center justify-center rounded-2xl bg-grouped-card">
          <SymbolView name="server.rack" size={26} tintColorClassName="accent-foreground" />
        </View>
      </View>
      <View className="max-w-sm items-center gap-2">
        <AppText
          accessibilityRole="header"
          textRole="title"
          className="text-center font-supaterm-bold"
        >
          {props.title}
        </AppText>
        {props.detail ? (
          <AppText textRole="body" className="text-center text-foreground-muted">
            {props.detail}
          </AppText>
        ) : null}
      </View>
      {props.onPress ? (
        <View>
          <Button icon="plus" label={props.action} tone="contrast" onPress={props.onPress} />
        </View>
      ) : null}
    </View>
  );
}
