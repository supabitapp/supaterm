import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type McpStartupFailure,
  type ProviderThreadId,
  type ThreadId,
} from "@supaterm/contracts";
import { useAtomValue } from "@effect/atom-react";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "@supaterm/icons";
import { useId, useRef, useState, type KeyboardEvent } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { ensureLocalApi } from "../../localApi";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button, InlineButton } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { T, useGT, useMessages } from "gt-react";

type SignIn =
  | { readonly phase: "starting" }
  | { readonly phase: "ready" | "finishing"; readonly url: string }
  | { readonly phase: "failed"; readonly url: string | null; readonly message: string };

const stopRowToggle = (event: KeyboardEvent<HTMLElement>) => event.stopPropagation();

/**
 * Signs an MCP server in from the notice that says it needs one. The agent
 * keeps the credential; the user approves in a browser, then pastes back the
 * address it lands on, which is often a localhost page on another machine.
 */
export function McpSignInAction({
  environmentId,
  threadId,
  providerThreadId,
  server,
  noticeAt,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly providerThreadId: ProviderThreadId;
  readonly server: string;
  /** When the environment raised the notice, in epoch milliseconds. */
  readonly noticeAt: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const formId = useId();
  const allowed = useAtomValue(threadEnvironment.mcpSignInStart.permissionAtom(environmentId));
  const signedIn = useAtomValue(
    threadEnvironment.mcpSignedInAtom(environmentId, { threadId, server, noticeAt }),
  );
  const canDismiss = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const dismissedServers = useAtomValue(serverEnvironment.mcpSignInDismissalsAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings);
  const start = useAtomCommand(threadEnvironment.mcpSignInStart, { reportFailure: false });
  const complete = useAtomCommand(threadEnvironment.mcpSignInComplete, { reportFailure: false });
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [signIn, setSignIn] = useState<SignIn | null>(null);
  const [callbackUrl, setCallbackUrl] = useState("");
  // Counts attempts, so a result that lands after a close or a restart changes nothing.
  const attempt = useRef(0);
  if (!allowed) return null;

  const input = { threadId, providerThreadId, server };
  const close = () => {
    attempt.current += 1;
    setSignIn(null);
  };
  const done = () => {
    close();
    toastManager.add({ type: "success", title: gt`Signed in to ${{ server }}` });
  };
  const begin = async () => {
    const current = ++attempt.current;
    setSignIn({ phase: "starting" });
    setCallbackUrl("");
    const result = await start({ environmentId, input });
    if (current !== attempt.current) return;
    if (result._tag === "Failure") {
      setSignIn({
        phase: "failed",
        url: null,
        message: formatEnvironmentQueryError(result.cause, m),
      });
    } else if (result.value.authorizationUrl === null) {
      done();
    } else {
      setSignIn({ phase: "ready", url: result.value.authorizationUrl });
    }
  };
  const finish = async (url: string) => {
    if (callbackUrl.trim().length === 0) return;
    const current = attempt.current;
    setSignIn({ phase: "finishing", url });
    const result = await complete({
      environmentId,
      input: { ...input, callbackUrl: callbackUrl.trim() },
    });
    if (current !== attempt.current) return;
    if (result._tag === "Failure") {
      setSignIn({ phase: "failed", url, message: formatEnvironmentQueryError(result.cause, m) });
    } else {
      done();
    }
  };
  const url = signIn !== null && signIn.phase !== "starting" ? signIn.url : null;

  return (
    <>
      {signedIn ? (
        <span className="shrink-0 text-sm text-success-foreground">
          <T>Signed in</T>
        </span>
      ) : turnedOff ? (
        <span className="shrink-0 text-sm text-muted-foreground">
          <T context="an MCP server agents no longer load">Turned off</T>
        </span>
      ) : (
        <>
          <InlineButton
            aria-label={gt`Sign in to ${{ server }}`}
            onClick={(event) => {
              event.stopPropagation();
              void begin();
            }}
            onKeyDown={stopRowToggle}
          >
            <T>Sign in</T>
          </InlineButton>
          {canDismiss && dismissedServers !== null && !dismissedServers.includes(server) ? (
            <InlineButton
              aria-label={gt`Don't ask to sign in to ${{ server }} again`}
              onClick={(event) => {
                event.stopPropagation();
                void updateSettings({
                  environmentId,
                  input: { patch: { dismissMcpSignIn: server } },
                });
              }}
              onKeyDown={stopRowToggle}
            >
              <T>Don't ask again</T>
            </InlineButton>
          ) : null}
        </>
      )}
    </>
  );
}

export function McpSessionSignIn({
  environmentId,
  target,
  server,
}: {
  readonly environmentId: EnvironmentId;
  readonly target: McpStartupFailure["signIn"];
  readonly server: string;
}) {
  const gt = useGT();
  const start = useAtomCommand(threadEnvironment.mcpSignInStart, { reportFailure: false });
  const complete = useAtomCommand(threadEnvironment.mcpSignInComplete, { reportFailure: false });
  const input = target && { ...target, server };
  const { begin, dialog } = useMcpSignInDialog(
    input
      ? {
          server,
          start: async () => {
            const result = await start({ environmentId, input });
            return result._tag === "Failure"
              ? { ok: false, message: formatEnvironmentQueryError(result.cause) }
              : { ok: true, value: result.value.authorizationUrl };
          },
          complete: async (callbackUrl) => {
            const result = await complete({ environmentId, input: { ...input, callbackUrl } });
            return result._tag === "Failure"
              ? { ok: false, message: formatEnvironmentQueryError(result.cause) }
              : { ok: true, value: result.value };
          },
        }
      : null,
  );
  return (
    <>
      {target ? (
        <InlineButton
          aria-label={gt`Sign in to ${{ server }}`}
          onClick={(event) => {
            event.stopPropagation();
            void begin();
          }}
          onKeyDown={stopRowToggle}
        >
          <T>Sign in</T>
        </InlineButton>
      ) : null}
      {dialog}
    </>
  );
}
