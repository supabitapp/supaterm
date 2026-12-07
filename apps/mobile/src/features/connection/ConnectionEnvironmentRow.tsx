import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import * as Dialog from "../../components/ui/Dialog";
import { ConnectionTraceId } from "./ConnectionTraceId";
import { SymbolView } from "../../components/ui/AppSymbol";
import { connectionAddressLabel } from "@supaterm/client-runtime/connection";
import { hasSavedBearerRoute, hostFreezeNotice } from "@supaterm/client-runtime/connection";
import { relayName } from "@supaterm/shared/relay/name";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import {
  AuthSettingsWriteScope,
  ENVIRONMENT_NAME_MAX_LENGTH,
  type EnvironmentId,
  resolveEnvironmentMachineKind,
} from "@supaterm/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { Button } from "../../components/ui/Button";
import { IconButton } from "../../components/ui/IconButton";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { environmentConnectionAddressAtom } from "../../state/presentation";
import { environmentPresentations } from "../../state/presentation";
import { ConnectionDiagnosisDetails, useConnectionDiagnosis } from "./ConnectionDiagnosisDetails";
import { ConnectionFormField } from "./ConnectionFormField";
import { ConnectionStatusDot } from "./ConnectionStatusDot";
import { DisclosureChevron } from "../../components/ui/DisclosureChevron";
import { environmentStatusText } from "./environmentStatusText";
import { msg, T, useGT, useMessages } from "gt-react-native";
import { m as resolveMessage } from "../../i18n/messages";
import type { MessageResolver } from "../../i18n/messages";

// Store captures present remote-looking addresses over loopback fixtures on a busy CI host.
const SHOWCASE_ENABLED = process.env.EXPO_PUBLIC_SHOWCASE === "1";

function connectionStatusLabel(
  environment: ConnectedEnvironmentSummary,
  resolve: MessageResolver,
): string | null {
  if (!environment.isEnabled && environment.connectionState !== "unsupported") {
    return resolve(msg({ context: "environment is switched off" })`Off`);
  }
  return environmentStatusText(
    {
      phase: environment.connectionState,
      error: environment.connectionError,
      ...(environment.i18nConnectionError === undefined
        ? {}
        : { i18nError: environment.i18nConnectionError }),
      traceId: environment.connectionErrorTraceId,
    },
    resolve,
  );
}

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
  const serverConfig = useAtomValue(
    serverEnvironment.configValueAtom(props.environment.environmentId),
  );
  const canWriteSettings = useEnvironmentScope(
    props.environment.environmentId,
    AuthSettingsWriteScope,
  );
  const renameEnvironment = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });
  const nameBlocked =
    props.environment.connectionState !== "connected" || serverConfig === null
      ? gt`Connect to this environment to rename it.`
      : serverConfig.environment.capabilities.environmentName !== true
        ? gt`Update Supaterm on this environment to rename it.`
        : !canWriteSettings
          ? gt`Your session on this environment cannot change its settings.`
          : null;
  // Follows the live name until edited, so a rename from another device is not undone here.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const name = nameDraft ?? props.environment.environmentLabel;
  const liveConnectionAddress = useAtomValue(
    environmentConnectionAddressAtom(props.environment.environmentId),
  );
  const connectionAddress =
    (SHOWCASE_ENABLED ? null : liveConnectionAddress) ??
    connectionAddressLabel(props.environment.displayUrl, m);
  const unsupported = props.environment.connectionState === "unsupported";
  const presentation = useAtomValue(
    environmentPresentations.presentationAtom(props.environment.environmentId),
  );
  const canRetry = presentation !== null && hasSavedBearerRoute(presentation.entry);
  const { diagnosis, state: connectionState } = useConnectionDiagnosis(
    props.environment.environmentId,
    presentation,
  );
  const enabled = props.environment.isEnabled && !unsupported;
  const statusLabel = connectionStatusLabel(props.environment, m);
  const statusTraceId = enabled ? props.environment.connectionErrorTraceId : null;
  const hasConnectionFailure = enabled && props.environment.connectionError !== null;
  const freeze =
    enabled && !SHOWCASE_ENABLED
      ? hostFreezeNotice(props.environment.environmentLabel, serverConfig?.lastEventLoopStall, m)
      : null;
  const isRetrying =
    enabled &&
    (props.environment.connectionState === "connecting" ||
      props.environment.connectionState === "reconnecting");
  const handleSave = async () => {
    const trimmedName = name.trim();
    if (
      nameBlocked === null &&
      trimmedName !== props.environment.environmentLabel &&
      trimmedName.length <= ENVIRONMENT_NAME_MAX_LENGTH
    ) {
      // An empty name gives the environment its machine's name.
      const renamed = await renameEnvironment({
        environmentId: props.environment.environmentId,
        input: { patch: { environmentName: trimmedName } },
      });
      if (renamed._tag === "Failure") {
        if (isAtomCommandInterrupted(renamed)) return;
        const error = squashAtomCommandFailure(renamed);
        Dialog.alert(
          gt`Could not rename environment`,
          error instanceof Error
            ? (errorDisplayMessage(error, resolveMessage) ?? error.message)
            : gt`The environment could not be renamed.`,
        );
        return;
      }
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
        ? (errorDisplayMessage(error, resolveMessage) ?? error.message)
        : gt`The environment could not be updated.`,
    );
  };

  const toggleLabel = props.opensDetails
    ? gt`Manage ${{ environment: props.environment.environmentLabel }}`
    : props.expanded
      ? gt`Collapse details for ${{ environment: props.environment.environmentLabel }}`
      : gt`Expand details for ${{ environment: props.environment.environmentLabel }}`;

  return (
    <View className="bg-grouped-card">
      <View className="flex-row items-center gap-3 px-4 py-3.5">
        <Pressable
          className="min-w-0 flex-1 gap-0.5 active:opacity-70"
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
              numberOfLines={1}
            >
              {props.environment.environmentLabel}
            </Text>
          </View>
          {connectionAddress.trim() ? (
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {connectionAddress}
            </Text>
          ) : null}
          {diagnosis ? (
            <>
              <Text className="text-xs text-danger-foreground">{diagnosis.headline}</Text>
              {connectionState.attempt > 0 ? (
                <Text className="text-xs text-foreground-muted">
                  {gt`Retrying · attempt ${{ attempt: connectionState.attempt }}`}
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
                ? gt`Unpin ${{ environment: props.environment.environmentLabel }}`
                : gt`Pin ${{ environment: props.environment.environmentLabel }}`
            }
            accessibilityState={{ selected: props.environment.isPinned }}
            onPress={() =>
              props.onSetPinned?.(props.environment.environmentId, !props.environment.isPinned)
            }
            className="min-h-10 min-w-10 items-center justify-center rounded-xl active:opacity-65"
          >
            <SymbolView
              name="pin"
              size={15}
              tintColorClassName={
                props.environment.isPinned ? "accent-foreground" : "accent-icon-subtle"
              }
              type="monochrome"
              style={{ opacity: props.environment.isPinned ? 1 : 0.45 }}
            />
          </Pressable>
        ) : null}

        <ThemedSwitch
          accessibilityLabel={gt`Enable ${{ environment: props.environment.environmentLabel }}`}
          style={{ alignSelf: "center" }}
          disabled={unsupported && !canRetry}
          onValueChange={(next) => props.onSetEnabled(props.environment.environmentId, next)}
          value={enabled}
        />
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
          {props.opensDetails ? (
            <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-subtle" />
          ) : (
            <DisclosureChevron
              expanded={props.expanded}
              size={12}
              tintColorClassName="accent-icon-subtle"
            />
          )}
        </Pressable>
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
                <Text className="text-xs font-supaterm-bold tracking-[0.8px] uppercase text-primary-foreground">
                  <T>Save</T>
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
