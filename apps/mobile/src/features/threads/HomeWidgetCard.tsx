import { useGT } from "gt-react-native";
import { Platform, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";

export function HomeWidgetCard({ title }: { title: string }) {
  const gt = useGT();
  return (
    <View className="gap-1 rounded-xl border border-border bg-card px-4 py-3">
      <Text className="text-sm font-semibold text-foreground">{title}</Text>
      <Text className="text-sm text-muted-foreground">
        {Platform.OS === "ios"
          ? gt`Add a Supaterm Custom widget to your Home Screen. Hold it, tap Edit Widget and choose this title.`
          : gt`Add a Supaterm Custom widget to your Home Screen and choose this title.`}
      </Text>
    </View>
  );
}
