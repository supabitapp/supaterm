import { LinkSeveralEnvironmentsAction } from "./LinkSeveralEnvironments";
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
import { AuthAccessReadScope, type EnvironmentId, type PeerLinkSummary } from "@supaterm/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { useCallback, useContext, useMemo, useState } from "react";
import { T, useGT, Var, useMessages } from "gt-react-native";
import { AppState, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useNowMinuteMs } from "../../lib/clock";
import { useEnvironments } from "../../state/environments";
import { peerLinkEnvironment } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope, useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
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
  if (hosts.length === 0) return null;
  return (
    <View className="mt-5 gap-3">
      <SettingsSection
        title={gt("Linked environments")}
        footer={gt(
          "Agents on a machine can work on the machines it links to. Each link goes one way. To link one, mention the other machine with @ in a thread on the machine that sends the work, and answer the agent's request.",
        )}
      >
        {hosts.map((environment, index) => (
          <View
            key={environment.environmentId}
            className={index === 0 ? undefined : "border-t border-border-subtle"}
          >
            <LinkSeveralEnvironmentsAction
              environmentId={environment.environmentId}
              environmentLabel={environment.label}
            />
            <LinkedEnvironmentHost
              environmentId={environment.environmentId}
              environmentLabel={hosts.length > 1 ? environment.label : null}
              incoming={incoming.get(environment.environmentId) ?? []}
            />
          </View>
        ))}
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

export function LinkedEnvironmentHost(props: {
  readonly environmentId: EnvironmentId;
  /** Names the environment when the screen lists more than one. */
  readonly environmentLabel: string | null;
  /** The other connected machines whose links reach this one. */
  readonly incoming?: ReadonlyArray<string>;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const canList = useEnvironmentScope(environmentId, AuthAccessReadScope);
  return (
    <>
      <ListRowLayout
        icon="link"
        label={props.environmentLabel ?? gt("Agents here work on your other machines")}
        {...(props.incoming && props.incoming.length > 0
          ? {
              description: gt("Linked from {environments}.", {
                environments: props.incoming.join(", "),
              }),
            }
          : {})}
      />
      {canList ? <LinkedEnvironmentsList environmentId={environmentId} /> : null}
    </>
  );
}

function LinkedEnvironmentsList({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const listAtom = peerLinkEnvironment.list({ environmentId, input: {} });
  const links = useEnvironmentQuery(listAtom);
  const { environments } = useEnvironments();
  const registry = useContext(RegistryContext);
  // Links change outside this client, and the shared list only revalidates when built, so
  // showing the screen and bringing the app back ask again.
  useFocusEffect(
    useCallback(() => {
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
  const now = DateTime.makeUnsafe(useNowMinuteMs());
  if (links.error)
    return <ListNote title={gt("Could not load linked environments")} body={links.error} />;
  if (!links.data) return <ListNote title={gt("Loading linked environments…")} />;
  if (links.data.links.length === 0) return null;
  const labels = linkLabels({ links: links.data.links, environments });
  return links.data.links.map((link) => (
    <LinkedEnvironmentRow
      key={link.environmentId}
      environmentId={environmentId}
      link={link}
      label={labels.get(link.environmentId) ?? link.label}
      health={peerLinkHealth(link, now)}
    />
  ));
}

function ListNote(props: { readonly title: string; readonly body?: string }) {
  return (
    <View className="gap-0.5 border-t border-border-subtle p-4">
      <Text className="text-sm text-foreground-muted">{props.title}</Text>
      {props.body ? (
        <Text selectable className="text-xs text-danger-foreground">
          {props.body}
        </Text>
      ) : null}
    </View>
  );
}

function LinkedEnvironmentRow(props: {
  readonly environmentId: EnvironmentId;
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
        gt("{label} did not answer", { label }),
        gt('Revoke "Supaterm · …" in {label}\'s Sharing & access to end the session there too.', {
          label,
        }),
      );
    }
    alertFailure(gt("Could not forget the link"), result);
  };
  return (
    <View className="flex-row items-center gap-3 border-t border-border-subtle py-4 pr-4 pl-12">
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-base font-supaterm-bold text-foreground" numberOfLines={1}>
          {label}
        </Text>
        <Text className="text-xs text-foreground-muted">
          <T>
            Agents here work there · <Var>{linkAccessLabel(link.access, messages)}</Var>
          </T>
        </Text>
        <Text
          className={
            health.kind === "reachable" && health.expiresInDays === null
              ? "text-xs text-foreground-muted"
              : "text-xs text-danger-foreground"
          }
          numberOfLines={2}
        >
          {peerLinkHealthText(health, messages)}
        </Text>
      </View>
      {canUnlink ? (
        <Button
          label={gt("Forget", { $context: "verb, removes a linked environment" })}
          accessibilityLabel={gt("Forget {label}", { label })}
          tone="danger"
          size="compact"
          loading={busy}
          onPress={() =>
            Dialog.confirm({
              title: gt("Forget {label}?", { label }),
              message: gt(
                "Agents here stop working there, and their session on {label} ends too if it answers.",
                { label },
              ),
              confirmText: gt("Forget", { $context: "verb, removes a linked environment" }),
              destructive: true,
              onConfirm: () => void forget(),
            })
          }
        />
      ) : null}
    </View>
  );
}
