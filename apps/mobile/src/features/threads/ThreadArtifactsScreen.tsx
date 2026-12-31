import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import {
  artifactFileExtension,
  filterArtifactGroups,
  type ArtifactGroup,
  type ArtifactVersion,
} from "@supaterm/client-runtime/state/threadArtifacts";
import { EnvironmentId, ThreadId } from "@supaterm/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { LegendList, useViewabilityAmount } from "@legendapp/list/react-native";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { Image, Platform, Pressable, View } from "react-native";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { AppBar, listSearchMode } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useContentBottomInset, useUnadjustedBottomInset } from "../../components/ui/useBarInset";
import { artifactThumbnailAtom, threadArtifactsAtom } from "../../state/threadArtifacts";
import { useOpenArtifact } from "./useThreadArtifactsMenu";

const VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 0 };

function Thumbnail({ item }: { item: Extract<ArtifactVersion, { kind: "render" }> }) {
  const uri = useAtomValue(artifactThumbnailAtom(item));
  return uri ? (
    <Image source={{ uri }} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
  ) : (
    <SymbolView name="doc.on.doc" size={26} tintColorClassName="accent-foreground-muted" />
  );
}

function ArtifactItem({
  group,
  open,
  list,
}: {
  list: boolean;
  group: ArtifactGroup;
  open: (item: ArtifactVersion) => void;
}) {
  const { latest, title, versions } = group;
  const [expanded, setExpanded] = useState(false);
  const [visible, setVisible] = useState(false);
  useViewabilityAmount<ArtifactGroup>((token) => setVisible(token.sizeVisible > 0));
  const gt = useGT();
  return (
    <View className={list ? "mx-2 border-b border-border py-3" : "px-2 pb-4"}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={latest.kind === "file" ? `${title}, ${latest.path}` : title}
        onPress={() => open(latest)}
        className={
          list ? "flex-row items-center gap-3 active:opacity-70" : "gap-2 active:opacity-70"
        }
      >
        <View
          className={
            list
              ? "h-10 w-14 items-center justify-center overflow-hidden rounded-lg bg-foreground/5"
              : "items-center justify-center gap-2 overflow-hidden rounded-xl border border-border bg-foreground/5"
          }
          style={list ? undefined : { aspectRatio: 1.5 }}
        >
          {latest.kind === "render" ? (
            visible && <Thumbnail key={latest.attachmentId} item={latest} />
          ) : (
            <>
              <PierreEntryIcon path={latest.path} kind="file" size={list ? 22 : 32} />
              {!list && (
                <Text className="text-xs font-medium text-foreground-muted">
                  {artifactFileExtension(latest.path)}
                </Text>
              )}
            </>
          )}
        </View>
        <View className={list ? "min-w-0 flex-1 gap-1" : ""}>
          <Text numberOfLines={2} className="font-medium text-foreground">
            {title}
          </Text>
          {(list || latest.kind === "file") && (
            <Text
              numberOfLines={1}
              ellipsizeMode="middle"
              className="text-xs text-foreground-muted"
            >
              {latest.kind === "file" ? latest.path : new Date(latest.updatedAt).toLocaleString()}
            </Text>
          )}
        </View>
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
  const bottom = useContentBottomInset() + useUnadjustedBottomInset();
  const [list, setList] = useState(false);
  const [search, setSearch] = useState("");
  const results = filterArtifactGroups(groups, search);
  return (
    <View className="flex-1">
      <AppBar
        title={gt`Artifacts`}
        onBack={() => navigation.goBack()}
        search={{
          mode: listSearchMode,
          value: search,
          onChangeText: setSearch,
          placeholder: gt`Search artifacts`,
        }}
        {...(Platform.OS === "android"
          ? {
              menus: [
                {
                  title: gt`View`,
                  icon: list ? "line.3.horizontal" : "square.grid.2x2",
                  items: [
                    {
                      id: "grid",
                      title: gt`Grid view`,
                      selected: !list,
                      onPress: () => setList(false),
                    },
                    {
                      id: "list",
                      title: gt`List view`,
                      selected: list,
                      onPress: () => setList(true),
                    },
                  ],
                },
              ],
            }
          : {
              actions: [
                {
                  icon: list ? "square.grid.2x2" : "line.3.horizontal",
                  accessibilityLabel: list ? gt`Grid view` : gt`List view`,
                  onPress: () => setList((current) => !current),
                },
              ],
            })}
      />
      <ScreenContent>
        <LegendList
          key={list ? "list" : "grid"}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderScrollComponent={NativeScrollView}
          contentInsetAdjustmentBehavior="never"
          viewabilityConfig={VIEWABILITY_CONFIG}
          extraData={open}
          recycleItems={false}
          drawDistance={100}
          estimatedItemSize={list ? 68 : 174}
          data={results}
          keyExtractor={(g) => g.key}
          numColumns={list ? 1 : 2}
          contentContainerStyle={{
            paddingHorizontal: 8,
            paddingTop: 16,
            paddingBottom: bottom + 12,
          }}
          ListEmptyComponent={
            <Text className="px-3 text-foreground-muted">
              {groups.length
                ? gt`No results`
                : failures.length
                  ? gt`Could not load artifacts`
                  : gt`No artifacts yet`}
            </Text>
          }
          renderItem={({ item }) => <ArtifactItem group={item} open={open} list={list} />}
        />
      </ScreenContent>
    </View>
  );
}
