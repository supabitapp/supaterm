import { scopeThreadRef } from "@supaterm/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type ProjectId,
  type ProviderThreadId,
  type ThreadId,
} from "@supaterm/contracts";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";
import { isAgentMcpServerOff, isSupatermMcpServer } from "@supaterm/shared/agentTools";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import * as Haptics from "expo-haptics";
import { msg, part, plural, T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { Sheet } from "../../components/ui/Sheet";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useQuietThreadShellSelector } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { WorkLogBlock, WorkLogIconSlot, WorkLogLabel } from "./work-log-layout";

interface McpSessionSignInTarget {
  readonly threadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
  readonly canDisable?: boolean;
  readonly server: string;
}

export type McpSignInTarget =
  | McpSessionSignInTarget
  /** A server of the environment's or a project's, signed in from Settings → Tools; Supaterm keeps it. */
  | { readonly gateway: true; readonly server: string; readonly projectId?: ProjectId };

const sessionInput = ({ threadId, providerThreadId, server }: McpSessionSignInTarget) => ({
  threadId,
  providerThreadId,
  server,
});

/**
 * Signs an agent's MCP server in from the notice that says it needs one, or one of the
 * environment's servers from Settings → Tools. The user approves in a browser, then pastes back
 * the address it lands on, which is often a localhost page on another machine.
 */
export function McpSignInSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly target: McpSignInTarget;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { target } = props;
  const { server } = target;
  const gateway = "gateway" in target;
  const start = useAtomCommand(threadEnvironment.mcpSignInStart, {
    label: "start MCP sign-in",
    reportFailure: false,
    reportDefect: false,
  });
  const complete = useAtomCommand(threadEnvironment.mcpSignInComplete, {
    label: "finish MCP sign-in",
    reportFailure: false,
    reportDefect: false,
  });
  const startGateway = useAtomCommand(serverEnvironment.mcpGatewaySignInStart, {
    label: "start MCP sign-in",
    reportFailure: false,
    reportDefect: false,
  });
  const completeGateway = useAtomCommand(serverEnvironment.mcpGatewaySignInComplete, {
    label: "finish MCP sign-in",
    reportFailure: false,
    reportDefect: false,
  });
  const gatewayInput = {
    server,
    ...(gateway && target.projectId !== undefined ? { projectId: target.projectId } : {}),
  };
  const canDismiss = useEnvironmentScope(props.environmentId, AuthSettingsWriteScope);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(props.environmentId));
  const dismissedServers = useAtomValue(
    serverEnvironment.mcpSignInDismissalsAtom(props.environmentId),
  );
  const canTurnOff = useAtomValue(
    serverEnvironment.canDisableAgentMcpServersAtom(props.environmentId),
  );
  const projectId = useQuietThreadShellSelector(
    gateway ? null : scopeThreadRef(props.environmentId, target.threadId),
    (thread) => thread?.projectId ?? null,
  );
  const ownServer =
    !gateway &&
    canTurnOff &&
    settings != null &&
    !isSupatermMcpServer(settings, server, projectId) &&
    (target.canDisable ?? !server.includes("."));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "stop MCP sign-in notices",
    reportFailure: false,
    reportDefect: false,
  });
  const [url, setUrl] = useState<string | null>(null);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A result that lands after the sheet closed must not open a browser or report anything.
  const closed = useRef(false);
  const close = () => {
    closed.current = true;
    props.onClose();
  };

  const failed = (result: AtomCommandResult<unknown, unknown> & { readonly _tag: "Failure" }) => {
    if (isAtomCommandInterrupted(result)) return;
    setError(
      errorDisplayMessage(squashAtomCommandFailure(result), m) ??
        m(msg("The sign-in couldn't continue. Try again.")),
    );
  };
  // The command marks the server signed in for the thread, which every notice about it shows.
  const signedIn = () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    close();
  };
  const openSignInPage = async () => {
    setBusy(true);
    setError(null);
    let page = url;
    if (page === null) {
      const result = gateway
        ? await startGateway({ environmentId: props.environmentId, input: gatewayInput })
        : await start({ environmentId: props.environmentId, input: sessionInput(target) });
      if (closed.current) return;
      if (result._tag === "Failure") {
        setBusy(false);
        failed(result);
        return;
      }
      if (result.value.authorizationUrl === null) {
        setBusy(false);
        signedIn();
        return;
      }
      page = result.value.authorizationUrl;
      setUrl(page);
    }
    setBusy(false);
    if (!(await tryOpenExternalUrl(page, "provider-auth"))) {
      setError(gt`Could not open the sign-in page.`);
    }
  };
  const finish = async () => {
    const pasted = callbackUrl.trim();
    if (pasted.length === 0) return;
    setBusy(true);
    setError(null);
    const result = gateway
      ? await completeGateway({
          environmentId: props.environmentId,
          input: { ...gatewayInput, callbackUrl: pasted },
        })
      : await complete({
          environmentId: props.environmentId,
          input: { ...sessionInput(target), callbackUrl: pasted },
        });
    if (closed.current) return;
    setBusy(false);
    if (result._tag === "Success") signedIn();
    else failed(result);
  };

  return (
    <Sheet title={gt`Sign in to ${{ server }}`} onClose={close}>
      <ScrollView
        className="flex-1 bg-sheet-solid"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        <Text className="font-sans text-sm leading-5 text-foreground-muted">
          <T>
            Approve access in your browser. It then opens a page that may not load: copy that page's
            address and paste it here.
          </T>
        </Text>
        <Button
          label={gt`Open sign-in page`}
          icon="globe"
          tone={url === null ? "primary" : "secondary"}
          disabled={busy}
          onPress={() => void openSignInPage()}
          fullWidth
        />
        {url !== null ? (
          <TextInput
            accessibilityLabel={gt`Address of the page your browser opened`}
            placeholder="http://127.0.0.1:…/callback?code=…"
            value={callbackUrl}
            onChangeText={setCallbackUrl}
            editable={!busy}
            autoCorrect={false}
            autoCapitalize="none"
            keyboardType="url"
            spellCheck={false}
            returnKeyType="done"
            onSubmitEditing={() => void finish()}
          />
        ) : null}
        {error !== null ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="font-sans text-sm text-danger-foreground"
          >
            {error}
          </Text>
        ) : null}
        {url !== null ? (
          <Button
            label={gt`Finish sign-in`}
            tone="primary"
            loading={busy}
            disabled={busy || callbackUrl.trim().length === 0}
            onPress={() => void finish()}
            fullWidth
          />
        ) : null}
        {canDismiss && settings != null && ownServer ? (
          <Button
            label={gt`Turn off`}
            accessibilityLabel={gt`Turn off ${{ server }} for agents in Supaterm`}
            tone="secondary"
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              setError(null);
              const result = await updateSettings({
                environmentId: props.environmentId,
                input: { patch: { setAgentMcpServerOff: { name: server, off: true } } },
              });
              if (closed.current) return;
              setBusy(false);
              if (result._tag === "Success") close();
              else failed(result);
            }}
            fullWidth
          />
        ) : !gateway &&
          canDismiss &&
          dismissedServers != null &&
          !dismissedServers.includes(server) ? (
          <Button
            label={gt`Don't ask again`}
            tone="secondary"
            disabled={busy}
            onPress={async () => {
              setBusy(true);
              setError(null);
              const result = await updateSettings({
                environmentId: props.environmentId,
                input: { patch: { dismissMcpSignIn: server } },
              });
              if (closed.current) return;
              setBusy(false);
              if (result._tag === "Success") close();
              else failed(result);
            }}
            fullWidth
          />
        ) : null}
        <Button label={gt`Cancel`} tone="text" onPress={close} fullWidth />
      </ScrollView>
    </Sheet>
  );
}

export function McpStartupSignIn({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const allowed = useAtomValue(threadEnvironment.mcpSignInStart.permissionAtom(environmentId));
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const [target, setTarget] = useState<McpSignInTarget | null>(null);
  if (!allowed || !settings) return null;
  const servers = new Map<string, McpSignInTarget>();
  for (const provider of providers ?? []) {
    if (!provider.enabled) continue;
    for (const { name, signIn, projectId, canDisable } of provider.mcpStartupFailures ?? []) {
      if (
        signIn?.threadId === threadId &&
        !settings.dismissedMcpSignIns.includes(name) &&
        !isAgentMcpServerOff(settings, name, projectId)
      ) {
        servers.set(name, { ...signIn, server: name, canDisable });
      }
    }
  }
  const [only] = servers.size === 1 ? servers.values() : [];
  const label = only
    ? gt`${{ server: only.server }} needs a sign-in`
    : gt`${plural({ count: servers.size }, { one: part`${{ count: servers.size }} MCP server needs a sign-in`, other: part`${{ count: servers.size }} MCP servers need a sign-in` })}`;
  const row = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      pointerEvents={only ? "auto" : "none"}
      onPress={() => {
        if (only) setTarget(only);
      }}
      className="min-h-[44px] flex-row items-center gap-1.5 rounded-md px-0.5 active:bg-subtle android:min-h-[48px]"
    >
      <WorkLogIconSlot>
        <SymbolView
          name="lock"
          size={14}
          weight="medium"
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
      </WorkLogIconSlot>
      <WorkLogLabel>{label}</WorkLogLabel>
      <Text className="shrink-0 pr-1 font-supaterm-medium text-sm text-primary-text">
        <T>Sign in</T>
      </Text>
    </Pressable>
  );
  return (
    <>
      {servers.size === 0 ? null : (
        <WorkLogBlock>
          {only ? (
            row
          ) : (
            <Menu
              accessible
              accessibilityRole="button"
              accessibilityLabel={label}
              title={gt`Sign in to a server`}
              actions={[...servers.keys()].map((server) => ({ id: server, title: server }))}
              onPressAction={({ nativeEvent }) => {
                const picked = servers.get(nativeEvent.event);
                if (picked) setTarget(picked);
              }}
            >
              {row}
            </Menu>
          )}
        </WorkLogBlock>
      )}
      {target !== null ? (
        <McpSignInSheet
          environmentId={environmentId}
          target={target}
          onClose={() => setTarget(null)}
        />
      ) : null}
    </>
  );
}
