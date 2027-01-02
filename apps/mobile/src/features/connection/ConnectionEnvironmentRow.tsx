import { useAtomValue } from "@effect/atom-react";
import { environmentActionLabelsAtom, relayLabelsAtom } from "../../state/presentation";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { useGT, useMessages } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { ConnectionTraceId } from "./ConnectionTraceId";
import { SymbolView } from "../../components/ui/AppSymbol";
import { relayName } from "@supaterm/shared/relay/name";
import { resolveEnvironmentNameEdit } from "@supaterm/client-runtime/environment-identity";
import type { AtomCommandResult } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ENVIRONMENT_NAME_MAX_LENGTH } from "@supaterm/contracts/environment";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowSeparator } from "../../components/ui/ListSection";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { ConnectionDiagnosisDetails } from "./ConnectionDiagnosisDetails";
import { ConnectionFormField } from "./ConnectionFormField";
import { ConnectionStatusDot } from "./ConnectionStatusDot";
import { DisclosureChevron } from "../../components/ui/DisclosureChevron";
import { useEnvironmentConnection, useEnvironmentRename } from "./useEnvironmentConnection";

export function ConnectionEnvironmentRow(props: {
  readonly environment: ConnectedEnvironmentSummary;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly onReconnect: (environmentId: EnvironmentId) => void;
  readonly onRemove: (environmentId: EnvironmentId) => void;
  readonly onSetEnabled: (environmentId: EnvironmentId, enabled: boolean) => void;
  readonly onSetPinned?: (environmentId: EnvironmentId, pinned: boolean) => void;
  readonly draftUrl?: string | undefined;
  readonly onDraftUrlChange?: (environmentId: EnvironmentId, url: string | undefined) => void;
  readonly onUpdate: (
    environmentId: EnvironmentId,
    updates: { readonly displayUrl: string },
  ) => Promise<AtomCommandResult<unknown, unknown>>;
}) {
  const gt = useGT();
  const m = useMessages();
  // Follows the live address until edited, so a route reorder is not saved back over here.
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const editedUrl = props.draftUrl ?? urlDraft;
  const url = editedUrl ?? props.environment.displayUrl;
  const setUrl = (nextUrl: string) => {
    setUrlDraft(nextUrl);
    props.onDraftUrlChange?.(props.environment.environmentId, nextUrl);
  };
  const isRelayAddress = relayName(props.environment.displayUrl) !== null;
  const { blocked: nameBlocked, rename } = useEnvironmentRename(props.environment);
  // Follows the live name until edited, so a rename from another device is not undone here.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const name = nameDraft ?? props.environment.environmentLabel;
  const {
    serverConfig,
    address: connectionAddress,
    relayPath,
    inFleet,
    unsupported,
    enabled,
    canRetry,
    diagnosis,
    statusLabel,
    statusTraceId,
    failed: hasConnectionFailure,
    freeze,
    retrying: isRetrying,
  } = useEnvironmentConnection(props.environment);
  const handleSave = async () => {
    const trimmedName = name.trim();
    if (
      nameBlocked === null &&
      trimmedName !== props.environment.environmentLabel &&
      trimmedName.length <= ENVIRONMENT_NAME_MAX_LENGTH
    ) {
      if (!(await rename(trimmedName))) return;
      setNameDraft(null);
    }
    const trimmedUrl = url.trim();
    if (editedUrl === null || trimmedUrl === props.environment.displayUrl) {
      setUrlDraft(null);
      props.onDraftUrlChange?.(props.environment.environmentId, undefined);
      props.onToggle();
      return;
    }
    const result = await props.onUpdate(props.environment.environmentId, {
      displayUrl: trimmedUrl,
    });
    if (AsyncResult.isSuccess(result)) {
      setUrlDraft(null);
      props.onDraftUrlChange?.(props.environment.environmentId, undefined);
      props.onToggle();
      return;
    }
    const error = Cause.squash(result.cause);
    Dialog.alert(
      gt`Could not update environment`,
      error instanceof Error
        ? (errorDisplayMessage(error, m) ?? error.message)
        : gt`The environment could not be updated.`,
    );
  };

  const displayLabel =
    useAtomValue(relayLabelsAtom).get(props.environment.environmentId) ??
    props.environment.environmentLabel;
  const actionLabel =
    useAtomValue(environmentActionLabelsAtom).get(props.environment.environmentId) ?? displayLabel;
  const toggleLabel = props.expanded
    ? gt`Collapse details for ${{ environment: actionLabel }}`
    : gt`Expand details for ${{ environment: actionLabel }}`;

  const statusDot = (
    <View className="-ms-1 h-[19px] justify-center">
      <ConnectionStatusDot
        state={enabled || unsupported ? props.environment.connectionState : "available"}
        pulse={isRetrying}
        size={8}
      />
    </View>
  );
  const address = connectionAddress.trim();
  const compactStatus =
    props.environment.connectionState === "connected" &&
    enabled &&
    !freeze &&
    !hasConnectionFailure &&
    !statusTraceId &&
    address !== "";
  const hasStatus = !compactStatus && Boolean(statusLabel || freeze);
  const [pressed, setPressed] = useState(false);
  const togglePress = {
    onPress: props.onToggle,
    onPressIn: () => setPressed(true),
    onPressOut: () => setPressed(false),
  };

  return (
    <View className="bg-grouped-card">
      <View className="z-10 flex-row items-center gap-3 px-4">
        <Pressable
          {...togglePress}
          className={cn(
            "min-h-[44px] android:min-h-[48px] min-w-0 flex-1 flex-row items-center gap-3",
            pressed && "opacity-70",
          )}
          accessibilityRole="button"
          accessibilityLabel={toggleLabel}
          accessibilityValue={{
            text: [
              inFleet ? gt({ context: "a group of the user's own computers" })`Fleet` : null,
              address,
              statusLabel,
              freeze?.title,
            ]
              .filter(Boolean)
              .join(", "),
          }}
        >
          <View className="size-6 items-center justify-center">
            <EnvironmentMachineSymbol
              kind={resolveEnvironmentMachineKind(serverConfig)}
              size={22}
              tintColorClassName="accent-icon"
            />
          </View>
          <Text textRole="body" className="min-w-0 flex-1 text-foreground" numberOfLines={1}>
            {displayLabel}
          </Text>
        </Pressable>

        {props.onSetPinned ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              props.environment.isPinned
                ? gt`Unpin ${{ environment: actionLabel }}`
                : gt`Pin ${{ environment: actionLabel }}`
            }
            accessibilityState={{ selected: props.environment.isPinned }}
            onPress={() =>
              props.onSetPinned?.(props.environment.environmentId, !props.environment.isPinned)
            }
            className="-mx-2 min-h-[44px] android:min-h-[48px] min-w-[44px] android:min-w-[48px] items-center justify-center active:opacity-60"
          >
            <SymbolView
              name={props.environment.isPinned ? "pin.fill" : "pin"}
              size={16}
              tintColorClassName={
                props.environment.isPinned ? "accent-foreground" : "accent-icon-muted"
              }
              type="monochrome"
            />
          </Pressable>
        ) : null}

        <View className="min-h-[44px] android:min-h-[48px] justify-center">
          <ThemedSwitch
            accessibilityLabel={gt`Enable ${{ environment: actionLabel }}`}
            disabled={unsupported && !canRetry}
            onValueChange={(next) => props.onSetEnabled(props.environment.environmentId, next)}
            value={enabled}
          />
        </View>
        <Pressable
          {...togglePress}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className={cn(
            "-ms-2 min-h-[44px] min-w-[44px] items-center justify-center android:min-h-[48px] android:min-w-[48px]",
            "-me-[15px] android:-me-[17px]",
            pressed && "opacity-70",
          )}
        >
          <DisclosureChevron
            expanded={props.expanded}
            size={14}
            tintColorClassName="accent-chevron"
          />
        </Pressable>
      </View>
      <Pressable
        {...togglePress}
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className={cn(
          "-mt-2.5 gap-0.5 pr-4 pb-3 pl-13 android:-mt-[11px]",
          pressed && "opacity-70",
        )}
      >
        {address || !hasStatus ? (
          <View className="flex-row items-start gap-1">
            {hasStatus ? null : statusDot}
            <Text
              textRole="footnote"
              className="min-w-0 flex-1 text-foreground-muted"
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {[
                inFleet ? gt({ context: "a group of the user's own computers" })`Fleet` : null,
                address,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
        ) : null}
        {props.expanded && relayPath?.peerIp ? (
          <Text textRole="footnote" className="text-foreground-muted" selectable>
            {relayPath.peerIp}
          </Text>
        ) : null}
        {hasStatus ? (
          <View className="flex-row items-start gap-1">
            {statusDot}
            <View className="min-w-0 flex-1 gap-0.5">
              {statusLabel ? (
                <Text
                  textRole="footnote"
                  className={
                    hasConnectionFailure ? "text-danger-foreground" : "text-foreground-muted"
                  }
                  numberOfLines={props.expanded || hasConnectionFailure ? undefined : 1}
                  selectable={props.expanded}
                >
                  {statusLabel}
                  {statusTraceId ? (
                    <ConnectionTraceId
                      traceId={statusTraceId}
                      tone={hasConnectionFailure ? "danger" : "muted"}
                      activation="longPress"
                    />
                  ) : null}
                </Text>
              ) : null}
              {freeze ? (
                <Text
                  textRole="footnote"
                  className="text-warning-foreground"
                  numberOfLines={props.expanded ? undefined : 1}
                >
                  {`${freeze.title}. ${freeze.description}`}
                </Text>
              ) : null}
            </View>
          </View>
        ) : null}
      </Pressable>

      {/* Opens in place without a resize or fade: those animations held the details back for
          about half a second on slower Android phones. */}
      {props.expanded ? (
        <>
          <View className="gap-3 px-4 pb-4">
            {diagnosis ? (
              <ConnectionDiagnosisDetails
                hostLabel={props.environment.environmentLabel}
                diagnosis={diagnosis}
              />
            ) : null}
            <ConnectionFormField
              label={gt({ context: "noun, environment name field" })`Name`}
              autoCapitalize="words"
              autoCorrect={false}
              placeholder={gt`Machine name`}
              editable={nameBlocked === null}
              value={name}
              onChange={({ nativeEvent: { text: proposedText, selection } }) => {
                const label = props.environment.environmentLabel;
                const hint = selection && { afterCaret: proposedText.length - selection.end };
                setNameDraft((draft) => {
                  const next = resolveEnvironmentNameEdit({
                    text: draft ?? label,
                    proposedText,
                    ...hint,
                  });
                  return next === label ? null : next;
                });
              }}
            />
            {nameBlocked !== null ? (
              <Text textRole="footnote" className="text-foreground-muted">
                {nameBlocked}
              </Text>
            ) : null}

            {isRelayAddress ? null : (
              <ConnectionFormField
                label="URL"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                placeholder="192.168.1.100:8080"
                value={url}
                onChangeText={setUrl}
              />
            )}

            <Button
              label={gt`Save`}
              tone="primary"
              fullWidth
              onPress={() => {
                void handleSave();
              }}
            />
          </View>
          <ListRowSeparator hasLeading />
          <ListActionRow
            icon="arrow.clockwise"
            label={gt`Reconnect environment`}
            disabled={!enabled}
            onPress={() => props.onReconnect(props.environment.environmentId)}
          />
          <ListRowSeparator hasLeading />
          <ListActionRow
            icon="trash"
            tone="danger"
            label={gt`Remove environment`}
            onPress={() => props.onRemove(props.environment.environmentId)}
          />
        </>
      ) : null}
    </View>
  );
}
