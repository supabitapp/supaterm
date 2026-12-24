import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import type { AtomCommandResult } from "@supaterm/client-runtime/state/runtime";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { ENVIRONMENT_NAME_MAX_LENGTH } from "@supaterm/contracts/environment";
import { relayName } from "@supaterm/shared/relay/name";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { ConnectionDiagnosisDetails } from "../connection/ConnectionDiagnosisDetails";
import { ConnectionStatusDot } from "../connection/ConnectionStatusDot";
import { ConnectionTraceId } from "../connection/ConnectionTraceId";
import {
  useEnvironmentConnection,
  useEnvironmentRename,
} from "../connection/useEnvironmentConnection";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

/** The top of an environment's page: whether it is connected, then what can be changed about it. */
export function EnvironmentConnectionSection(props: {
  readonly environment: ConnectedEnvironmentSummary;
  readonly onReconnect: (environmentId: EnvironmentId) => void;
  readonly onSetEnabled: (environmentId: EnvironmentId, enabled: boolean) => void;
  readonly onSetPinned: (environmentId: EnvironmentId, pinned: boolean) => void;
  readonly onUpdate: (
    environmentId: EnvironmentId,
    updates: { readonly displayUrl: string },
  ) => Promise<AtomCommandResult<unknown, unknown>>;
}) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const { environment } = props;
  const environmentId = environment.environmentId;
  const connection = useEnvironmentConnection(environment);
  const { blocked: renameBlocked, rename } = useEnvironmentRename(environment);
  const failing = connection.diagnosis !== null || connection.failed;
  const connectionNotes = Boolean(
    connection.relayPath ||
    (connection.diagnosis ? connection.attempt > 0 : connection.statusTraceId) ||
    connection.freeze,
  );
  const updateFailedTitle = gt`Could not update environment`;
  const updateFailedMessage = gt`The environment could not be updated.`;

  const promptName = () =>
    Dialog.prompt({
      title: gt`Rename environment`,
      placeholder: gt`Machine name`,
      initialValue: environment.environmentLabel,
      cancelText: gt`Cancel`,
      confirmText: gt`Save`,
      onConfirm: (value) => {
        const name = value.trim().slice(0, ENVIRONMENT_NAME_MAX_LENGTH);
        if (name !== environment.environmentLabel) void rename(name);
      },
    });

  const promptAddress = () =>
    Dialog.prompt({
      title: gt`Address`,
      placeholder: "192.168.1.100:8080",
      initialValue: environment.displayUrl,
      cancelText: gt`Cancel`,
      confirmText: gt`Save`,
      onConfirm: (value) => {
        const displayUrl = value.trim();
        if (displayUrl === environment.displayUrl) return;
        void props.onUpdate(environmentId, { displayUrl }).then((result) => {
          if (AsyncResult.isSuccess(result)) return;
          const error = Cause.squash(result.cause);
          Dialog.alert(
            updateFailedTitle,
            error instanceof Error
              ? (errorDisplayMessage(error, resolveMessage) ?? error.message)
              : updateFailedMessage,
          );
        });
      },
    });

  return (
    <>
      <SettingsSection separated separatorInset="text">
        <ListRowLayout
          leading={
            <ConnectionStatusDot
              state={
                connection.enabled || connection.unsupported
                  ? environment.connectionState
                  : "available"
              }
              pulse={connection.retrying}
              size={10}
            />
          }
          label={
            connection.diagnosis?.headline ?? connection.statusLabel ?? environment.environmentLabel
          }
          tone={failing ? "danger" : "default"}
          meta={
            connectionNotes ? (
              <>
                {connection.relayPath ? (
                  <Text textRole="footnote" selectable className="text-foreground-muted">
                    {connection.address}
                    {connection.relayPath.peerIp ? `\n${connection.relayPath.peerIp}` : null}
                  </Text>
                ) : null}
                {connection.diagnosis && connection.attempt > 0 ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`Retrying · attempt ${{ attempt: connection.attempt }}`}
                  </Text>
                ) : null}
                {!connection.diagnosis && connection.statusTraceId ? (
                  <Text textRole="footnote" selectable className="text-foreground-muted">
                    <ConnectionTraceId
                      traceId={connection.statusTraceId}
                      tone={connection.failed ? "danger" : "muted"}
                      activation="longPress"
                    />
                  </Text>
                ) : null}
                {connection.freeze ? (
                  <Text textRole="footnote" className="text-warning-foreground">
                    {`${connection.freeze.title}. ${connection.freeze.description}`}
                  </Text>
                ) : null}
              </>
            ) : undefined
          }
          accessory={
            <ThemedSwitch
              accessibilityLabel={gt`Enable ${{ environment: environment.environmentLabel }}`}
              style={{ alignSelf: "center" }}
              disabled={connection.unsupported && !connection.canRetry}
              onValueChange={(next) => props.onSetEnabled(environmentId, next)}
              value={connection.enabled}
            />
          }
        />
        <SettingsSwitchRow
          icon="pin"
          label={gt({ context: "verb, keep the environment at the top" })`Pin`}
          subtitle={gt`Pinned environments come first in environment pickers.`}
          value={environment.isPinned}
          onValueChange={(pinned) => props.onSetPinned(environmentId, pinned)}
        />
      </SettingsSection>
      <SettingsSection separated separatorInset="text">
        <ListActionRow
          icon="pencil"
          label={gt({ context: "noun, environment name field" })`Name`}
          description={renameBlocked ?? environment.environmentLabel}
          disabled={renameBlocked !== null}
          onPress={promptName}
        />
        {relayName(environment.displayUrl) === null ? (
          <ListActionRow
            icon="link"
            label={gt`Address`}
            description={environment.displayUrl}
            onPress={promptAddress}
          />
        ) : null}
        <ListActionRow
          icon="arrow.clockwise"
          label={gt`Reconnect`}
          disabled={!connection.enabled}
          onPress={() => props.onReconnect(environmentId)}
        />
      </SettingsSection>
      {connection.diagnosis ? (
        <SettingsSection title={gt`Diagnostics`}>
          <View className="p-4">
            <ConnectionDiagnosisDetails
              hostLabel={environment.environmentLabel}
              diagnosis={connection.diagnosis}
            />
          </View>
        </SettingsSection>
      ) : null}
    </>
  );
}
