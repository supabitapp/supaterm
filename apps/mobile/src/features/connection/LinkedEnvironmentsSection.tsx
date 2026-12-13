import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import { linkLabels, supportsPeerLinks } from "@supaterm/client-runtime/link-request";
import {
  incomingLinkNames,
  peerLinkHealth,
  peerLinkHealthText,
  type PeerLinkHealth,
} from "@supaterm/client-runtime/state/peerLinks";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  AuthAccessReadScope,
  resolveEnvironmentMachineKind,
  type EnvironmentId,
  type PeerLinkSummary,
} from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { useCallback, useContext, useMemo, useState } from "react";
import { useGT, useMessages } from "gt-react-native";
import { AppState, Pressable, View } from "react-native";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/environmentMachineSymbols";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { DisclosureChevron } from "../../components/ui/DisclosureChevron";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { useNowMinuteMs } from "../../lib/clock";
import { type EnvironmentPresentation, useEnvironments } from "../../state/environments";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { LinkSeveralEnvironmentsAction } from "./LinkSeveralEnvironments";
import { linkAccessLabel } from "../threads/thread-settings-options";

const alertFailure = (title: string, result: AtomCommandResult<unknown, unknown>) => {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
  const failure = squashAtomCommandFailure(result);
  Dialog.alert(title, failure instanceof Error ? failure.message : String(failure));
};

export function LinkedEnvironmentsSections() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const hosts = useMemo(
    () =>
      environments.filter(
        (environment) =>
          environment.connection.phase === "connected" &&
          supportsPeerLinks(environment.serverConfig),
      ),
    [environments],
  );
  const incoming = useIncomingLinkNames(hosts);
  const [expansion, setExpansion] = useState<ReadonlyMap<EnvironmentId, boolean>>(() => new Map());
  if (hosts.length === 0) return null;
  return (
    <View className="mt-5 gap-3">
      <SettingsSection
        title={gt`Linked environments`}
        footer={gt`Links go one way. To add a link, @mention another machine in a thread and approve the request.`}
      >
        {hosts.map((environment, index) => {
          const id = environment.environmentId;
          const expanded = expansion.get(id) ?? hosts.length === 1;
          return (
            <View key={id}>
              {index > 0 ? <ListRowSeparator hasLeading /> : null}
              <LinkedEnvironmentHost
                environment={environment}
                incoming={incoming.get(id) ?? []}
                expanded={expanded}
                onToggle={() => setExpansion((current) => new Map(current).set(id, !expanded))}
              />
            </View>
          );
        })}
      </SettingsSection>
    </View>
  );
}

/** Reads each readable host's links once, for every host row to share. */
function useIncomingLinkNames(
  sources: ReadonlyArray<{ readonly environmentId: EnvironmentId; readonly label: string }>,
) {
  const readable = useEnvironmentsWithScope(sources, AuthAccessReadScope);
  const permitted = sources.filter((source) => readable.has(source.environmentId));
  const results = useAtomValue(
    peerLinkEnvironment.lists(permitted.map((source) => source.environmentId)),
  );
  const nowMs = useNowMinuteMs();
  return incomingLinkNames({
    sources: permitted.flatMap((source, index) => {
      const result = results[index];
      return result !== undefined && AsyncResult.isSuccess(result)
        ? [{ label: source.label, links: result.value.links }]
        : [];
    }),
    now: DateTime.makeUnsafe(nowMs),
  });
}

function useOutgoingLinks(environmentId: EnvironmentId) {
  const gt = useGT();
  const canList = useEnvironmentScope(environmentId, AuthAccessReadScope);
  const listAtom = canList ? peerLinkEnvironment.list({ environmentId, input: {} }) : null;
  const links = useEnvironmentQuery(listAtom);
  const registry = useContext(RegistryContext);
  // Links change outside this client, and the shared list only revalidates when built, so
  // showing the screen and bringing the app back ask again.
  useFocusEffect(
    useCallback(() => {
      if (!listAtom) return;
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
  return {
    targets: links.error ? [] : (links.data?.links ?? []),
    error: links.error,
    emptyText: !canList
      ? null
      : links.data
        ? gt`No outgoing links`
        : gt`Loading linked environments…`,
  };
}

function LinkedEnvironmentHost(props: {
  readonly environment: EnvironmentPresentation;
  readonly incoming: ReadonlyArray<string>;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const { environment, incoming, expanded } = props;
  const { environmentId, label } = environment;
  const gt = useGT();
  const messages = useMessages();
  const { targets, error, emptyText } = useOutgoingLinks(environmentId);
  const { environments } = useEnvironments();
  const canLink = useAtomValue(peerLinkEnvironment.link.permissionAtom(environmentId));
  const showLinkAction = canLink && environments.length >= 3;
  const now = DateTime.makeUnsafe(useNowMinuteMs());
  const labels = linkLabels({ links: targets, environments });
  const rows = targets.map((link) => ({
    link,
    label: labels.get(link.environmentId) ?? link.label,
    health: peerLinkHealth(link, now),
  }));
  const warning = rows.find(({ health }) => !isHealthy(health));
  const incomingText = incoming.length
    ? gt`Linked from ${{ environments: incoming.join(", ") }}.`
    : null;
  const hasDetails = rows.length > 0 || Boolean(error);
  const expandable = hasDetails || showLinkAction;
  let summary: string | null = null;
  if (error) summary = gt`Could not load linked environments`;
  else if (!hasDetails) summary = incomingText ?? emptyText;
  else if (!expanded) {
    summary = warning
      ? `${warning.label} · ${peerLinkHealthText(warning.health, messages)}`
      : gt`Links to ${{ environments: rows.map((row) => row.label).join(", ") }}`;
  }

  const header = (
    <ListRowLayout
      icon={ENVIRONMENT_MACHINE_SYMBOLS[resolveEnvironmentMachineKind(environment.serverConfig)]}
      label={<Text className="font-supaterm-bold">{label}</Text>}
      meta={
        summary ? (
          <Text
            textRole="footnote"
            className={error || warning ? "text-danger-foreground" : "text-foreground-muted"}
            numberOfLines={expandable && !expanded ? 2 : undefined}
          >
            {summary}
          </Text>
        ) : null
      }
      accessory={
        expandable ? (
          <DisclosureChevron expanded={expanded} size={14} tintColorClassName="accent-icon-muted" />
        ) : null
      }
    />
  );
  return (
    <>
      {expandable ? (
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={[label, summary].filter(Boolean).join(", ")}
          accessibilityState={{ expanded }}
          onPress={props.onToggle}
          className="active:bg-subtle"
        >
          {header}
        </RowPressable>
      ) : (
        header
      )}
      {expandable && expanded ? (
        <>
          {error ? (
            <Text selectable textRole="footnote" className="pl-13 pr-4 pb-3 text-danger-foreground">
              {error}
            </Text>
          ) : null}
          {rows.map((row) => (
            <LinkedEnvironmentRow
              key={row.link.environmentId}
              environmentId={environmentId}
              source={label}
              {...row}
            />
          ))}
          {incomingText && hasDetails ? (
            <>
              <ListRowSeparator hasLeading />
              <View
                accessible
                accessibilityLabel={incomingText}
                className="flex-row items-center gap-2 pl-13 pr-4 py-3"
              >
                <SymbolView
                  name="arrow.left"
                  size={16}
                  tintColorClassName="accent-icon-muted"
                  type="monochrome"
                />
                <Text textRole="footnote" className="flex-1 text-foreground-muted">
                  {incomingText}
                </Text>
              </View>
            </>
          ) : null}
          {showLinkAction ? (
            <LinkSeveralEnvironmentsAction environmentId={environmentId} environmentLabel={label} />
          ) : null}
        </>
      ) : null}
    </>
  );
}

function isHealthy(health: PeerLinkHealth) {
  return health.kind === "reachable" && health.expiresInDays === null;
}

function LinkedEnvironmentRow(props: {
  readonly environmentId: EnvironmentId;
  readonly source: string;
  readonly link: PeerLinkSummary;
  readonly health: PeerLinkHealth;
  /** What this client calls the linked environment. */
  readonly label: string;
}) {
  const messages = useMessages();
  const { environmentId, link, health, label } = props;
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
    alertFailure(gt`Could not forget the link`, result);
  };
  const healthy = isHealthy(health);
  const status = peerLinkHealthText(health, messages);
  const access = linkAccessLabel(link.access, messages);
  return (
    <>
      <ListRowSeparator hasLeading />
      <View className="flex-row items-center gap-2 pl-13 pr-2 py-1.5">
        <View
          className="min-w-0 flex-1 flex-row items-center gap-2"
          accessible
          accessibilityLabel={[gt`Links to ${{ environments: label }}`, access, status].join(", ")}
        >
          <SymbolView
            name="arrow.right"
            size={16}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
          <View className="min-w-0 flex-1 gap-0.5 py-0.5">
            <Text textRole="body">{label}</Text>
            <Text textRole="footnote" className="text-foreground-muted">
              {healthy ? `${access} · ${status}` : access}
            </Text>
            {!healthy ? (
              <Text textRole="footnote" className="text-danger-foreground">
                {status}
              </Text>
            ) : null}
          </View>
        </View>
        {canUnlink ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Forget link from ${{ source: props.source }} to ${{ label }}`}
            accessibilityState={{ busy, disabled: busy }}
            disabled={busy}
            className="size-[48px] items-center justify-center active:opacity-60"
            onPress={() =>
              Dialog.confirm({
                title: gt`Forget ${{ label }}?`,
                message: gt`Agents on ${{ source: props.source }} will lose access to ${{ label }}. If it responds, their session there will end too.`,
                confirmText: gt({ context: "verb, removes a linked environment" })`Forget`,
                destructive: true,
                onConfirm: () => void forget(),
              })
            }
          >
            {busy ? (
              <AppActivityIndicator colorClassName="accent-icon-muted" />
            ) : (
              <SymbolView
                name="xmark.circle"
                size={20}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            )}
          </Pressable>
        ) : null}
      </View>
    </>
  );
}
