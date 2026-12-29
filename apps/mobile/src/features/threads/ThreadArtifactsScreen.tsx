import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import type {
  ArtifactGroup,
  ArtifactVersion,
} from "@supaterm/client-runtime/state/threadArtifacts";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { LegendList, useViewabilityAmount } from "@legendapp/list/react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { Image, Pressable, View } from "react-native";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useUnadjustedBottomInset } from "../../components/ui/useBarInset";
import { artifactThumbnailAtom, threadArtifactsAtom } from "../../state/threadArtifacts";
import { useOpenArtifact } from "./useThreadArtifactsMenu";

const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 0 };

function Thumbnail({ item }: { item: Extract<ArtifactVersion, { kind: "render" }> }) {
  const uri = useAtomValue(artifactThumbnailAtom(item));
  return uri ? (
    <Image source={{ uri }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
  ) : (
    <SymbolView name="doc.on.doc" size={26} tintColorClassName="text-foreground-muted" />
  );
}

function Tile({ group, open }: { group: ArtifactGroup; open: (item: ArtifactVersion) => void }) {
  const { latest, title, versions } = group;
  const [expanded, setExpanded] = useState(false);
  const [visible, setVisible] = useState(false);
  useViewabilityAmount<ArtifactGroup>((token) => setVisible(token.sizeVisible > 0));
  const gt = useGT();
  return (
    <View className="px-2 pb-4">
      <Pressable
        accessibilityRole="button"
        onPress={() => open(latest)}
        className="gap-2 active:opacity-70"
      >
        <View
          className="items-center justify-center overflow-hidden rounded-xl border border-border bg-foreground/5"
          style={{ aspectRatio: 1.5 }}
        >
          {latest.kind === "render" ? (
            visible && <Thumbnail item={latest} />
          ) : (
            <SymbolView name="doc.text" size={26} tintColorClassName="text-foreground-muted" />
          )}
        </View>
        <Text numberOfLines={2} className="font-medium text-foreground">
          {title}
        </Text>
        {latest.kind === "file" && (
          <Text numberOfLines={1} ellipsizeMode="middle" className="text-xs text-foreground-muted">
            {latest.path}
          </Text>
        )}
      </Pressable>
      {versions.length > 1 && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          hitSlop={6}
          onPress={() => setExpanded(!expanded)}
          className="py-1"
        >
          <Text className="text-sm text-foreground-muted">
            {gt`Versions`} ({versions.length})
          </Text>
        </Pressable>
      )}
      {expanded &&
        versions.slice(1).map((v, i) => (
          <Pressable
            accessibilityRole="button"
            key={v.itemId}
            className="py-2"
            onPress={() => open(v)}
          >
            <Text className="text-sm text-foreground">
              v{versions.length - i - 1} · {new Date(v.updatedAt).toLocaleDateString()}
            </Text>
          </Pressable>
        ))}
    </View>
  );
}

export function ThreadArtifactsScreen({
  route,
}: StaticScreenProps<{ environmentId: string; threadId: string }>) {
  const gt = useGT();
  const navigation = useNavigation();
  const target = scopeThreadRef(
    EnvironmentId.make(route.params.environmentId),
    ThreadId.make(route.params.threadId),
  );
  const open = useOpenArtifact(target);
  const { groups, failures } = useAtomValue(threadArtifactsAtom(target));
  const bottom = useUnadjustedBottomInset();
  return (
    <View className="flex-1">
      <AppBar title={gt`Artifacts`} onBack={() => navigation.goBack()} />
      <ScreenContent>
        <LegendList
          renderScrollComponent={NativeScrollView}
          contentInsetAdjustmentBehavior="automatic"
          viewabilityConfig={VIEWABILITY_CONFIG}
          extraData={open}
          recycleItems={false}
          drawDistance={100}
          estimatedItemSize={184}
          data={groups}
          keyExtractor={(g) => g.key}
          numColumns={2}
          contentContainerStyle={{
            paddingHorizontal: 8,
            paddingTop: 16,
            paddingBottom: bottom + 12,
          }}
          ListEmptyComponent={
            <Text className="px-3 text-foreground-muted">
              {failures.length ? gt`Could not load artifacts` : gt`No artifacts yet`}
            </Text>
          }
          renderItem={({ item }) => <Tile group={item} open={open} />}
        />
      </ScreenContent>
    </View>
  );
}
