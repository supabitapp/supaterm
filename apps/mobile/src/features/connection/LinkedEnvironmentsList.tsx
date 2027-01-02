import { useGT, useMessages } from "gt-react-native";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { type LinkDraft, renewLinkDraft } from "@supaterm/client-runtime/link-form";
import { supportsPeerLinks } from "@supaterm/client-runtime/link-request";
import {
  canConfigureAutomaticMoves,
  peerLinkAddresses,
  peerLinkHealth,
  peerLinkHealthText,
} from "@supaterm/client-runtime/state/peerLinks";
import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
} from "@supaterm/client-runtime/state/runtime";
import { LegendList } from "@legendapp/list/react-native";
import { useFocusEffect, useIsFocused } from "@react-navigation/native";
import { AuthAccessReadScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { PeerLinkSummary } from "@supaterm/contracts/peerLink";
import * as DateTime from "effect/DateTime";
import { useCallback, useContext, useState } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { LIST_SECTION_RADIUS } from "../../components/ui/ListSection";
import { useScreenScrollBottomInset } from "../../components/ui/ScreenScrollView";
import { useNowMinuteMs } from "../../lib/clock";
import { environmentCatalog } from "../../connection/catalog";
import { useEnvironmentServerConfig } from "../../state/entities";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { EnvironmentEmptyState } from "../settings/EnvironmentEmptyState";
import { ProblemRow } from "../settings/components/ProblemRow";
import { LINK_SYMBOL } from "../threads/LinkRequestCard";
import { linkAccessLabel } from "../threads/thread-settings-options";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { LinkSeveralEnvironmentsAction } from "./LinkSeveralEnvironments";

type ListItem =
  | { readonly kind: "add" | "loading" }
  | { readonly kind: "problem"; readonly reason: string }
  | { readonly kind: "link"; readonly link: PeerLinkSummary };

export function LinkedEnvironmentsList(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly onLink: (draft: LinkDraft | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const screenInset = useScreenScrollBottomInset();
  const config = useEnvironmentServerConfig(props.environmentId);
  const canRead = useEnvironmentScope(props.environmentId, AuthAccessReadScope);
  const supported = canRead && supportsPeerLinks(config);
  const listAtom = supported
    ? peerLinkEnvironment.list({ environmentId: props.environmentId, input: {} })
    : null;
  const links = useEnvironmentQuery(listAtom);
  const registry = useContext(RegistryContext);
  useFocusEffect(
    useCallback(() => {
      if (listAtom === null) return;
      const askAgain = () => {
        if (!registry.get(listAtom).waiting) registry.refresh(listAtom);
      };
      askAgain();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") askAgain();
      });
      return () => subscription.remove();
    }, [listAtom, registry]),
  );
  const focused = useIsFocused();
  const nowMs = useNowMinuteMs(focused && supported && (links.data?.links.length ?? 0) > 0);
  const canLink = useAtomValue(peerLinkEnvironment.link.permissionAtom(props.environmentId));
  const canUnlink = useAtomValue(peerLinkEnvironment.unlink.permissionAtom(props.environmentId));
  const unlink = useAtomCommand(peerLinkEnvironment.unlink, {
    label: "unlink environment",
    reportFailure: false,
  });
  const canChange = useAtomValue(
    peerLinkEnvironment.setAutomaticMoves.permissionAtom(props.environmentId),
  );
  const update = useAtomCommand(peerLinkEnvironment.setAutomaticMoves, { reportFailure: false });
  const [busyLinks, setBusyLinks] = useState<ReadonlySet<EnvironmentId>>(new Set());
  const known = useAtomValue(environmentCatalog.catalogValueAtom).entries;
  if (!supported) return null;
  const now = DateTime.makeUnsafe(nowMs);

  const linkLabel = (link: PeerLinkSummary) =>
    known.get(link.environmentId)?.target.label ?? link.label;

  const change = async (link: PeerLinkSummary) => {
    setBusyLinks((ids) => new Set(ids).add(link.environmentId));
    const result = await update({
      environmentId: props.environmentId,
      input: {
        environmentId: link.environmentId,
        linkedAt: link.linkedAt,
        enabled: !link.automaticThreadMoves,
      },
    });
    setBusyLinks((ids) => new Set([...ids].filter((id) => id !== link.environmentId)));
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(
        gt`Could not update automatic thread moves`,
        atomCommandFailureMessage(result, m),
      );
    }
  };

  const forget = async (link: PeerLinkSummary) => {
    setBusyLinks((ids) => new Set(ids).add(link.environmentId));
    const result = await unlink({
      environmentId: props.environmentId,
      input: { environmentId: link.environmentId },
    });
    setBusyLinks((ids) => new Set([...ids].filter((id) => id !== link.environmentId)));
    if (result._tag === "Success") {
      if (result.value.removed && result.value.endedThere !== true) {
        Dialog.alert(
          gt`${{ label: linkLabel(link) }} did not answer`,
          gt`Revoke "Supaterm · …" in ${{ label: linkLabel(link) }}'s Sharing & access to end the session there too.`,
        );
      }
    } else if (!isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Could not forget the link`, atomCommandFailureMessage(result, m));
    }
  };
  const confirmForget = (link: PeerLinkSummary) =>
    void Dialog.confirm({
      title: gt`Forget ${{ label: linkLabel(link) }}?`,
      message: gt`Agents on ${{ environment: props.environmentLabel }} stop working there.`,
      confirmText: gt`Forget`,
      destructive: true,
      onConfirm: () => void forget(link),
    });
  const open = (link: PeerLinkSummary, status: string) =>
    Dialog.alert(
      linkLabel(link),
      [
        ...(link.fleet === true ? [gt`Through the fleet`] : []),
        `${linkAccessLabel(link.access, m)} · ${status}`,
        ...peerLinkAddresses(link),
      ].join("\n"),
      [
        ...(canLink && link.fleet !== true
          ? [
              {
                text: gt`Link again`,
                onPress: () => props.onLink(renewLinkDraft(link, known.has(link.environmentId))),
              },
            ]
          : []),
        ...(canUnlink && link.fleet !== true
          ? [
              {
                text: gt`Forget`,
                onPress: () => confirmForget(link),
              },
            ]
          : []),
        { text: gt`Close`, style: "cancel" },
      ],
    );

  const showMoves =
    canChange &&
    links.data?.links.some(
      (link) => canConfigureAutomaticMoves(link) && peerLinkHealth(link, now).kind !== "expired",
    );
  const empty = !links.error && links.data?.links.length === 0;
  const items: ReadonlyArray<ListItem> = [
    ...(canLink && !empty ? [{ kind: "add" } as const] : []),
    ...(links.error
      ? [{ kind: "problem", reason: links.error } as const]
      : links.data === null
        ? [{ kind: "loading" } as const]
        : links.data.links.map((link) => ({ kind: "link", link }) as const)),
  ];
  const renderItem = ({ item, index }: { readonly item: ListItem; readonly index: number }) => (
    <View
      className="overflow-hidden border-continuous bg-grouped-card"
      style={{
        borderTopLeftRadius: index === 0 ? LIST_SECTION_RADIUS : 0,
        borderTopRightRadius: index === 0 ? LIST_SECTION_RADIUS : 0,
        borderBottomLeftRadius: index === items.length - 1 ? LIST_SECTION_RADIUS : 0,
        borderBottomRightRadius: index === items.length - 1 ? LIST_SECTION_RADIUS : 0,
      }}
    >
      {index > 0 ? (
        <View className="ml-4 bg-border-subtle" style={{ height: StyleSheet.hairlineWidth }} />
      ) : null}
      {showMoves && item.kind === "link" && item.link === links.data?.links[0] ? (
        <Text
          textRole="caption"
          className="w-28 self-end pt-2 text-center text-foreground-muted"
          lineBreakStrategyIOS="push-out"
        >
          {gt`Automatic thread moves`}
        </Text>
      ) : null}
      {row(item)}
    </View>
  );
  const row = (item: ListItem) => {
    switch (item.kind) {
      case "add":
        return (
          <ListRow icon="plus" label={gt`Link an environment`} onPress={() => props.onLink(null)} />
        );
      case "problem":
        return (
          <ProblemRow
            title={gt`Could not load linked environments`}
            reason={item.reason}
            retry={links.refresh}
          />
        );
      case "loading":
        return (
          <ListActionRow
            label={gt`Loading linked environments…`}
            loading
            onPress={() => undefined}
          />
        );
      case "link": {
        const { link } = item;
        const health = peerLinkHealth(link, now);
        const status = peerLinkHealthText(health, m);
        const through = link.fleet === true ? gt`Through the fleet` : null;
        const offline = gt({ context: "connection status" })`Offline`;
        const summary =
          health.kind === "unreachable"
            ? { description: [through, offline].filter(Boolean).join(" · ") }
            : health.kind === "reachable" && (through !== null || health.expiresInDays === null)
              ? { description: through ?? status }
              : { description: through ?? undefined, problem: status };
        const busy = busyLinks.has(link.environmentId);
        const automatic = link.automaticThreadMoves === true;
        const label = linkLabel(link);
        return (
          <View className="flex-row items-center">
            <View className="flex-1">
              <ListRow
                icon={LINK_SYMBOL}
                label={label}
                oneLine
                disabled={busy}
                {...summary}
                onPress={() => open(link, status)}
              />
            </View>
            {canChange && health.kind !== "expired" && canConfigureAutomaticMoves(link) ? (
              <Pressable
                accessibilityRole="switch"
                accessibilityLabel={gt`Allow automatic thread moves from ${{ from: props.environmentLabel }} to ${{ to: label }}`}
                accessibilityState={{ checked: automatic, disabled: busy }}
                disabled={busy}
                onPress={() => void change(link)}
                className="min-h-[48px] w-28 items-center justify-center active:opacity-70"
              >
                <View
                  pointerEvents="none"
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                >
                  <ThemedSwitch disabled={busy} value={automatic} />
                </View>
              </Pressable>
            ) : null}
          </View>
        );
      }
    }
  };

  return (
    <LegendList
      renderScrollComponent={NativeScrollView}
      className="flex-1"
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        paddingHorizontal: 20,
        paddingTop: 16,
        paddingBottom: Math.max(insets.bottom, 18) + 18 + screenInset,
      }}
      data={items}
      extraData={{
        nowMs,
        busyLinks,
        count: items.length,
        showMoves,
        canChange,
        canLink,
        canUnlink,
        known,
      }}
      ListEmptyComponent={
        empty ? (
          <EnvironmentEmptyState
            linked
            title={gt`No linked environments`}
            detail={
              canLink
                ? gt`Link another machine so agents on ${{ environment: props.environmentLabel }} can work with its threads.`
                : undefined
            }
            action={gt`Link an environment`}
            onPress={canLink ? () => props.onLink(null) : undefined}
          />
        ) : null
      }
      estimatedItemSize={66}
      recycleItems
      keyExtractor={(item) =>
        item.kind === "link" ? `link:${item.link.environmentId}` : item.kind
      }
      renderItem={renderItem}
      ListFooterComponent={
        <View className="gap-6">
          {empty ? null : (
            <Text textRole="footnote" className="px-4 pt-2 text-foreground-muted">
              {gt`Agents on ${{ environment: props.environmentLabel }} can work with threads there.`}
            </Text>
          )}
          {canLink && known.size > 1 ? (
            <LinkSeveralEnvironmentsAction environmentId={props.environmentId} />
          ) : null}
        </View>
      }
    />
  );
}
