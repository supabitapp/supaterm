import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import { supportsPeerLinks } from "@supaterm/client-runtime/link-request";
import {
  peerLinkAddresses,
  peerLinkHealth,
  peerLinkHealthText,
} from "@supaterm/client-runtime/state/peerLinks";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { sessionDeniesScope } from "@supaterm/client-runtime/state/session";
import {
  AuthAccessReadScope,
  resolveEnvironmentMachineKind,
  type EnvironmentId,
  type PeerLinkSummary,
} from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { useContext, useState } from "react";
import { T, Var, useGT, useMessages } from "gt-react-native";
import { AppState, Pressable, View } from "react-native";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/environmentMachineSymbols";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { useNowMinuteMs } from "../../lib/clock";
import { type EnvironmentPresentation, useEnvironments } from "../../state/environments";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { formatEnvironmentQueryError } from "../../state/query";
import { environmentSession, sessionHasScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { linkAccessLabel } from "../threads/thread-settings-options";
import { LinkEnvironmentsAction } from "./LinkSeveralEnvironments";

const linkListsAtom = Atom.family((key: string) => {
  const ids: ReadonlyArray<EnvironmentId> = JSON.parse(key);
  return Atom.make((get) =>
    ids.map((environmentId) => {
      const session = get(environmentSession.sessionStateAtom(environmentId));
      const canLink = get(peerLinkEnvironment.link.permissionAtom(environmentId));
      const list = sessionHasScope(session, AuthAccessReadScope)
        ? peerLinkEnvironment.list({ environmentId, input: {} })
        : null;
      return {
        canLink,
        list,
        denied: sessionDeniesScope(session, AuthAccessReadScope),
        result: list ? get(list) : session._tag === "Failure" ? session : null,
      };
    }),
  );
});

function useLinkLists(hosts: ReadonlyArray<EnvironmentPresentation>) {
  const atom = linkListsAtom(JSON.stringify(hosts.map((host) => host.environmentId)));
  const registry = useContext(RegistryContext);
  useFocusEffect(() => {
    const refresh = () => {
      for (const { list } of registry.get(atom)) {
        if (list && !registry.get(list).waiting) registry.refresh(list);
      }
    };
    refresh();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  });
  return useAtomValue(atom);
}

export function LinkedEnvironmentsSections() {
  const gt = useGT();
  const messages = useMessages();
  const { environments, presentationById } = useEnvironments();
  const hosts = environments.filter(
    (host) => host.connection.phase === "connected" && supportsPeerLinks(host.serverConfig),
  );
  const lists = useLinkLists(hosts);
  if (hosts.length === 0) return null;
  const sources = hosts.filter((_, index) => lists[index]?.canLink);
  const groups = hosts.flatMap((source, index) => {
    const { denied, result } = lists[index]!;
    const { environmentId, label } = source;
    if (denied || result?._tag === "Failure") {
      return (
        <View key={environmentId} className="gap-1 px-4 py-3">
          <Text textRole="footnote" className="text-foreground-secondary">
            {denied
              ? gt`This app may not read the links ${{ label }} holds.`
              : gt`Could not load links from ${{ source: label }}`}
          </Text>
          {!denied && result?._tag === "Failure" ? (
            <Text selectable textRole="footnote" className="text-danger-foreground">
              {formatEnvironmentQueryError(result.cause, messages)}
            </Text>
          ) : null}
        </View>
      );
    }
    if (result?._tag !== "Success" || result.value.links.length === 0) return [];
    return (
      <View key={environmentId} className="pt-3 pb-1.5">
        <View className="flex-row items-center gap-2 px-4 pb-1">
          <View
            className="size-5 items-center justify-center"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <SymbolView
              name={ENVIRONMENT_MACHINE_SYMBOLS[resolveEnvironmentMachineKind(source.serverConfig)]}
              size={18}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </View>
          <Text
            accessibilityRole="header"
            textRole="body"
            className="flex-1 font-supaterm-semibold"
          >
            <T>
              Agents on <Var>{label}</Var>
            </T>
          </Text>
        </View>
        {result.value.links.map((link) => (
          <LinkedEnvironmentRow
            key={link.environmentId}
            source={source}
            link={link}
            label={presentationById.get(link.environmentId)?.entry.target.label ?? link.label}
          />
        ))}
      </View>
    );
  });
  const pending = lists.some(
    ({ denied, result }) => !denied && (!result || result._tag === "Initial"),
  );
  const canLink = sources.length > 0 && environments.length > 1;
  return (
    <View className={canLink ? "mt-2" : "mt-5"}>
      <SettingsSection
        title={gt`Linked environments`}
        trailing={canLink ? <LinkEnvironmentsAction sources={sources} /> : null}
      >
        {groups.map((group, index) => (
          <View key={group.key}>
            {index > 0 ? <ListRowSeparator /> : null}
            {group}
          </View>
        ))}
        {pending || groups.length === 0 ? (
          <Text
            accessibilityLiveRegion="polite"
            textRole="footnote"
            className="px-4 py-3 text-foreground-muted"
          >
            {pending
              ? gt`Loading linked environments…`
              : canLink
                ? gt`Link two machines so agents on one can work on the other.`
                : gt`Links go one way. To add a link, @mention another machine in a thread and approve the request.`}
          </Text>
        ) : null}
      </SettingsSection>
    </View>
  );
}

function LinkedEnvironmentRow(props: {
  readonly source: EnvironmentPresentation;
  readonly link: PeerLinkSummary;
  readonly label: string;
}) {
  const messages = useMessages();
  const { source, link, label } = props;
  const { environmentId } = source;
  const health = peerLinkHealth(link, DateTime.makeUnsafe(useNowMinuteMs()));
  const gt = useGT();
  const unlink = useAtomCommand(peerLinkEnvironment.unlink, { label: "unlink environment" });
  const canUnlink = useAtomValue(peerLinkEnvironment.unlink.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const forget = async () => {
    setBusy(true);
    const result = await unlink({ environmentId, input: { environmentId: link.environmentId } });
    setBusy(false);
    if (result._tag === "Success" && result.value.removed && result.value.endedThere !== true) {
      Dialog.alert(
        gt`${{ label }} did not answer`,
        gt`Revoke "Supaterm · …" in ${{ label }}'s Sharing & access to end the session there too.`,
      );
    }
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Could not forget the link`,
        failure instanceof Error ? failure.message : String(failure),
      );
    }
  };
  const healthy = health.kind === "reachable" && health.expiresInDays === null;
  const status = peerLinkHealthText(health, messages);
  const access = linkAccessLabel(link.access, messages);
  const addresses = healthy ? "" : peerLinkAddresses(link).join(", ");
  const forgetLabel = gt({ context: "verb, removes a linked environment" })`Forget`;
  return (
    <View className="py-1">
      <View className="flex-row items-center gap-2 pl-4 pr-1">
        <View
          className="min-w-0 flex-1 flex-row items-start gap-2"
          accessible
          accessibilityLabel={[gt`Links to ${{ environments: label }}`, access, status].join(", ")}
        >
          <View className="h-6 w-5 items-center justify-center">
            <SymbolView
              name="arrow.right"
              size={15}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <Text textRole="body">{label}</Text>
            <View className="flex-row flex-wrap items-center gap-x-3 gap-y-0.5">
              <Text textRole="label" className="text-foreground-muted">
                {access}
              </Text>
              {healthy ? (
                <View className="max-w-full flex-row items-center gap-1.5">
                  <View className="size-2 rounded-full bg-emerald-500" />
                  <Text textRole="label" className="shrink text-foreground-muted">
                    {status}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>
        {canUnlink ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Forget link from ${{ source: source.label }} to ${{ target: label }}`}
            accessibilityState={{ busy, disabled: busy }}
            disabled={busy}
            className="min-h-[48px] min-w-[48px] max-w-[40%] items-center justify-center px-3 active:opacity-60"
            onPress={() =>
              Dialog.confirm({
                title: gt`Forget ${{ label }}?`,
                message: gt`Agents on ${{ source: source.label }} will lose access to ${{ label }}. If it responds, their session there will end too.`,
                confirmText: forgetLabel,
                destructive: true,
                onConfirm: () => void forget(),
              })
            }
          >
            <Text
              textRole="footnote"
              className={
                busy
                  ? "font-supaterm-medium opacity-0"
                  : "font-supaterm-medium text-foreground-secondary"
              }
            >
              {forgetLabel}
            </Text>
            {busy ? (
              <View className="absolute">
                <AppActivityIndicator colorClassName="accent-icon-muted" />
              </View>
            ) : null}
          </Pressable>
        ) : null}
      </View>
      {!healthy ? (
        <View className="gap-0.5 pl-11 pr-4 pt-0.5">
          <View
            className="flex-row items-start gap-1.5"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <SymbolView
              name={health.kind === "reachable" ? "clock" : "exclamationmark.triangle"}
              size={14}
              tintColorClassName={
                health.kind === "reachable"
                  ? "accent-warning-foreground"
                  : "accent-danger-foreground"
              }
              type="monochrome"
            />
            <Text
              textRole="label"
              className={
                health.kind === "reachable"
                  ? "flex-1 text-warning-foreground"
                  : "flex-1 text-danger-foreground"
              }
            >
              {status}
            </Text>
          </View>
          {addresses ? (
            <Text
              selectable
              accessibilityLabel={gt`Address`}
              accessibilityValue={{ text: addresses }}
              textRole="label"
              className="text-foreground-muted"
            >
              {addresses}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
