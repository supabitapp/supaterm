import { useAtomValue } from "@effect/atom-react";
import {
  canConfigureAutomaticMoves,
  peerLinkAddresses,
  peerLinkHealth,
  peerLinkHealthText,
} from "@supaterm/client-runtime/state/peerLinks";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import type { PeerLinkSummary } from "@supaterm/contracts/peerLink";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import * as DateTime from "effect/DateTime";
import { useState } from "react";
import { T, Var, useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/environmentMachineSymbols";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { IconButton } from "../../components/ui/IconButton";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { useNowMinuteMs } from "../../lib/clock";
import type { EnvironmentPresentation } from "../../state/environments";
import { peerLinkEnvironment, usePeerLinkLists } from "../../state/peerLinks";
import { formatEnvironmentQueryError } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";
import { linkAccessLabel } from "../threads/thread-settings-options";
import { LinkEnvironmentsAction } from "./LinkSeveralEnvironments";

export function LinkedEnvironmentsSections() {
  const gt = useGT();
  const messages = useMessages();
  const { hosts, labels } = usePeerLinkLists();
  if (hosts.length === 0) return null;
  const sources = hosts.filter((host) => host.canLink).map((host) => host.source);
  const showLink = sources.length > 0 && labels.size > 1;
  const pending = hosts.some(({ outgoing }) => outgoing.state === "loading");
  const visible = hosts.filter(
    ({ outgoing }) =>
      outgoing.state !== "loading" && (outgoing.state !== "loaded" || outgoing.links.length > 0),
  );
  const note = pending
    ? gt`Loading linked environments…`
    : visible.length > 0
      ? null
      : showLink
        ? gt`Link two machines so agents on one can work on the other.`
        : gt`Links go one way. To add a link, @mention another machine in a thread and approve the request.`;
  return (
    <View className="gap-2">
      <SettingsSection
        title={gt`Linked environments`}
        trailing={showLink ? <LinkEnvironmentsAction sources={sources} /> : null}
      >
        {visible.map(({ source, outgoing }, index) => (
          <View key={source.environmentId}>
            {index > 0 ? <ListRowSeparator /> : null}
            {outgoing.state === "loaded" ? (
              <LinkedEnvironmentGroup source={source} links={outgoing.links}>
                {outgoing.links.map((link) => (
                  <LinkedEnvironmentRow
                    key={link.environmentId}
                    source={source}
                    link={link}
                    label={labels.get(link.environmentId) ?? link.label}
                  />
                ))}
              </LinkedEnvironmentGroup>
            ) : outgoing.state === "unknown" ? (
              <Text textRole="footnote" className="px-4 py-3 text-foreground-secondary">
                {gt`This app may not read the links ${{ label: source.label }} holds.`}
              </Text>
            ) : outgoing.state === "error" ? (
              <View className="gap-1 px-4 py-3">
                <Text textRole="footnote" className="text-foreground-secondary">
                  {gt`Could not load links from ${{ source: source.label }}`}
                </Text>
                <Text selectable textRole="footnote" className="text-danger-foreground">
                  {formatEnvironmentQueryError(outgoing.cause, messages)}
                </Text>
              </View>
            ) : null}
          </View>
        ))}
      </SettingsSection>
      {note ? (
        <Text
          accessibilityLiveRegion="polite"
          textRole="footnote"
          lineBreakStrategyIOS="push-out"
          className="px-4 text-foreground-muted"
        >
          {note}
        </Text>
      ) : null}
    </View>
  );
}

function LinkedEnvironmentGroup({
  source,
  links,
  children,
}: {
  readonly source: Pick<EnvironmentPresentation, "environmentId" | "label" | "serverConfig">;
  readonly links: readonly PeerLinkSummary[];
  readonly children: React.ReactNode;
}) {
  const gt = useGT();
  const canChange = useAtomValue(
    peerLinkEnvironment.setAutomaticMoves.permissionAtom(source.environmentId),
  );
  return (
    <View className="pt-3 pb-1.5">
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
          textRole="footnote"
          className="flex-1 font-supaterm-semibold"
        >
          <T>
            Agents on <Var>{source.label}</Var>
          </T>
        </Text>
        {canChange && links.some(canConfigureAutomaticMoves) ? (
          <Text
            textRole="caption"
            className="max-w-[40%] text-center text-foreground-muted"
            lineBreakStrategyIOS="push-out"
          >
            {gt`Automatic thread moves`}
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function LinkedEnvironmentRow(props: {
  readonly source: Pick<EnvironmentPresentation, "environmentId" | "label">;
  readonly link: PeerLinkSummary;
  readonly label: string;
}) {
  const messages = useMessages();
  const { source, link, label } = props;
  const { environmentId } = source;
  const health = peerLinkHealth(link, DateTime.makeUnsafe(useNowMinuteMs()));
  const gt = useGT();
  const unlink = useAtomCommand(peerLinkEnvironment.unlink, { label: "unlink environment" });
  const update = useAtomCommand(peerLinkEnvironment.setAutomaticMoves);
  const canChange = useAtomValue(
    peerLinkEnvironment.setAutomaticMoves.permissionAtom(environmentId),
  );
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const automatic = link.automaticThreadMoves === true;
  const change = async () => {
    setSaving(true);
    const result = await update({
      environmentId,
      input: { environmentId: link.environmentId, linkedAt: link.linkedAt, enabled: !automatic },
    });
    setSaving(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Could not update automatic thread moves`,
        failure instanceof Error ? failure.message : String(failure),
      );
    }
  };
  const canUnlink = useAtomValue(peerLinkEnvironment.unlink.permissionAtom(environmentId));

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
  const reachable = health.kind === "reachable";
  const offline = health.kind === "unreachable";
  const inline = offline || (reachable && health.expiresInDays === null);
  const status = offline
    ? gt({ context: "connection status" })`Offline`
    : peerLinkHealthText(health, messages);
  const access = linkAccessLabel(link.access, messages);
  const addresses = peerLinkAddresses(link).join(", ");
  const diagnostics = offline ? [health.detail, addresses].filter(Boolean).join("\n") : "";
  const forgetLabel = gt({ context: "verb, removes a linked environment" })`Forget`;
  return (
    <View className="py-1">
      <View className="flex-row items-center gap-1 pl-4 pr-1">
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
              <Text textRole="footnote" className="text-foreground-muted">
                {access}
              </Text>
              {inline ? (
                <View className="max-w-full flex-row items-center gap-1.5">
                  <View
                    className={
                      offline
                        ? "size-2 rounded-full border border-foreground-muted"
                        : "size-2 rounded-full bg-emerald-500"
                    }
                  />
                  <Text textRole="footnote" className="shrink text-foreground-muted">
                    {status}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>
        {diagnostics ? (
          <IconButton
            accessibilityLabel={gt`Show connection details for ${{ title: label }}`}
            icon="info.circle"
            tintColorClassName="accent-icon-muted"
            onPress={() => Dialog.alert(label, diagnostics)}
          />
        ) : null}
        {canChange && canConfigureAutomaticMoves(link) ? (
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel={gt`Allow automatic thread moves from ${{ from: source.label }} to ${{ to: label }}`}
            accessibilityState={{ checked: automatic, disabled: saving || busy }}
            disabled={saving || busy}
            onPress={change}
            className="min-h-[48px] items-center justify-center active:opacity-70"
          >
            <View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <ThemedSwitch disabled={saving || busy} value={automatic} />
            </View>
          </Pressable>
        ) : null}
        {canUnlink ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Forget link from ${{ source: source.label }} to ${{ target: label }}`}
            accessibilityState={{ busy, disabled: busy }}
            disabled={busy}
            className="size-[48px] items-center justify-center active:opacity-60"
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
            {busy ? (
              <AppActivityIndicator colorClassName="accent-icon-muted" />
            ) : (
              <SymbolView
                name="xmark.circle"
                size={19}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            )}
          </Pressable>
        ) : null}
      </View>
      {!inline ? (
        <View className="gap-0.5 pl-11 pr-4 pt-0.5">
          <View
            className="flex-row items-start gap-1.5"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <SymbolView
              name={reachable ? "clock" : "exclamationmark.triangle"}
              size={14}
              tintColorClassName={
                reachable ? "accent-warning-foreground" : "accent-danger-foreground"
              }
              type="monochrome"
            />
            <Text
              textRole="footnote"
              className={
                reachable ? "flex-1 text-warning-foreground" : "flex-1 text-danger-foreground"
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
              textRole="footnote"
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
