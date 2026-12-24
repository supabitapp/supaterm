import { useAtomValue } from "@effect/atom-react";
import { environmentActionLabelsAtom, relayLabelsAtom } from "../../state/presentation";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { useGT, useMessages } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { ConnectionTraceId } from "./ConnectionTraceId";
import { SymbolView } from "../../components/ui/AppSymbol";
import { relayName } from "@supaterm/shared/relay/name";
import type { AtomCommandResult } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ENVIRONMENT_NAME_MAX_LENGTH } from "@supaterm/contracts/environment";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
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
  readonly opensDetails?: boolean;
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
  const toggleLabel = props.opensDetails
    ? gt`Manage ${{ environment: actionLabel }}`
    : props.expanded
      ? gt`Collapse details for ${{ environment: actionLabel }}`
      : gt`Expand details for ${{ environment: actionLabel }}`;

  return (
    <View className="bg-grouped-card">
      <View className="flex-row items-start gap-2.5 px-4 py-3">
        <Pressable
          className="min-h-[44px] android:min-h-[48px] min-w-0 flex-1 justify-center gap-0.5 active:opacity-70"
          accessibilityRole="button"
          accessibilityLabel={toggleLabel}
          onPress={props.onToggle}
        >
          <View className="flex-row items-center gap-1.5">
            <ConnectionStatusDot
              state={enabled || unsupported ? props.environment.connectionState : "available"}
              pulse={isRetrying}
              size={8}
            />
            <EnvironmentMachineSymbol
              kind={resolveEnvironmentMachineKind(serverConfig)}
              size={14}
              tintColorClassName="accent-foreground-muted"
            />
            <Text
              className="min-w-0 flex-shrink text-base font-supaterm-bold leading-snug text-foreground"
              numberOfLines={2}
            >
              {displayLabel}
            </Text>
          </View>
          {connectionAddress.trim() ? (
            <Text className="text-xs text-foreground-muted" numberOfLines={2}>
              {connectionAddress}
            </Text>
          ) : null}
          {props.expanded && relayPath?.peerIp ? (
            <Text className="text-xs text-foreground-muted" selectable>
              {relayPath.peerIp}
            </Text>
          ) : null}
          {diagnosis ? (
            <>
              <Text className="text-xs text-danger-foreground">{diagnosis.headline}</Text>
              {diagnosis.retryAttempt !== null ? (
                <Text className="text-xs text-foreground-muted tabular-nums">
                  {gt`Retrying · attempt ${{ attempt: diagnosis.retryAttempt }}`}
                </Text>
              ) : null}
            </>
          ) : statusLabel ? (
            <Text
              className={cn(
                "text-xs",
                hasConnectionFailure ? "text-danger-foreground" : "text-foreground-muted",
              )}
              numberOfLines={props.expanded ? undefined : 1}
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
              className="text-xs text-warning-foreground"
              numberOfLines={props.expanded ? undefined : 1}
            >
              {`${freeze.title}. ${freeze.description}`}
            </Text>
          ) : null}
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
            className="min-h-[44px] android:min-h-[48px] min-w-[44px] android:min-w-[48px] items-center justify-center rounded-xl active:opacity-65"
          >
            <SymbolView
              name="pin"
              size={15}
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
        {!props.opensDetails ? (
          <Pressable
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            onPress={props.onToggle}
            style={{
              minWidth: 44,
              minHeight: 44,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <DisclosureChevron
              expanded={props.expanded}
              size={12}
              tintColorClassName="accent-icon-subtle"
            />
          </Pressable>
        ) : null}
      </View>

      {/* Opens in place without a resize or fade: those animations held the details back for
          about half a second on slower Android phones. */}
      {props.expanded ? (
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
            maxLength={ENVIRONMENT_NAME_MAX_LENGTH}
            editable={nameBlocked === null}
            value={name}
            onChangeText={(next) =>
              setNameDraft(next === props.environment.environmentLabel ? null : next)
            }
          />
          {nameBlocked !== null ? (
            <Text className="text-xs text-foreground-muted">{nameBlocked}</Text>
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

          {Platform.OS === "android" ? (
            <View className="flex-row items-center justify-end gap-2">
              <View className="flex-1">
                <Button
                  label={gt`Save`}
                  tone="primary"
                  fullWidth
                  onPress={() => {
                    void handleSave();
                  }}
                />
              </View>
              <IconButton
                accessibilityLabel={gt`Reconnect environment`}
                icon="arrow.clockwise"
                variant="tonal"
                disabled={!enabled}
                onPress={() => props.onReconnect(props.environment.environmentId)}
              />
              <IconButton
                accessibilityLabel={gt`Remove environment`}
                icon="trash"
                variant="danger"
                onPress={() => props.onRemove(props.environment.environmentId)}
              />
            </View>
          ) : (
            <View className="flex-row justify-end gap-2">
              <Pressable
                className="min-h-[42px] flex-1 flex-row items-center justify-center gap-1.5 rounded-[14px] bg-primary px-3.5 py-2.5 active:opacity-70"
                onPress={handleSave}
              >
                <SymbolView
                  name="checkmark"
                  size={13}
                  tintColorClassName="accent-primary-foreground"
                  type="monochrome"
                />
                <Text className="text-xs font-supaterm-bold tracking-[0.8px] text-primary-foreground">
                  {gt`Save`.toUpperCase()}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Reconnect environment`}
                accessibilityState={{ disabled: !enabled }}
                className="h-[42px] w-[42px] items-center justify-center rounded-[14px] border border-input-border bg-input active:opacity-70 disabled:opacity-40"
                disabled={!enabled}
                onPress={() => props.onReconnect(props.environment.environmentId)}
              >
                <SymbolView
                  name="arrow.clockwise"
                  size={14}
                  tintColorClassName="accent-icon-subtle"
                  type="monochrome"
                />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Remove environment`}
                className="h-[42px] w-[42px] items-center justify-center rounded-[14px] border border-danger-border bg-danger active:opacity-70"
                onPress={() => props.onRemove(props.environment.environmentId)}
              >
                <SymbolView
                  name="trash"
                  size={14}
                  tintColorClassName="accent-danger-foreground"
                  type="monochrome"
                />
              </Pressable>
            </View>
          )}
        </View>
      ) : null}
    </View>
  );
}
