import { environmentMcpUrl, environmentSignInMcpUrls } from "@supaterm/client-runtime/connection";
import { supportsPeerLinks } from "@supaterm/client-runtime/link-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { AuthMcpClientAccess } from "@supaterm/contracts";
import {
  managedCapabilityDenial,
  managedRuntimeModeDenial,
} from "@supaterm/client-runtime/contract-labels";
import { isLocalLoopbackHost } from "@supaterm/shared/hostClassification";
import { CheckIcon, CopyIcon, PlugIcon } from "@supaterm/icons";
import { useState } from "react";

import { namedClipboardTarget, useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowSecond } from "~/hooks/useNowSecond";
import { authEnvironment } from "~/state/auth";
import { useManagedPolicy } from "~/state/managedPolicy";
import { type EnvironmentPresentation, useEnvironmentIdentities } from "~/state/environments";
import { peerLinkEnvironment } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { usePreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { AccessOption, accessConfig } from "../auth/ConnectAgentSurface";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { RadioGroup } from "../ui/radio-group";
import { Spinner } from "../ui/spinner";
import { useGT, T, useMessages } from "gt-react";

const APPROVAL_CODE_LABEL = "App sign-in";

type MintedCode = { readonly credential: string; readonly expiresAt: number };

/** Mints a one-use code that approves one app's MCP sign-in on `environment` at a chosen level. */
export function UseInAnotherAppDialog({
  environment,
}: {
  readonly environment: EnvironmentPresentation;
}) {
  const gt = useGT();
  const messages = useMessages();
  const environmentId = environment.environmentId;
  const createPairingCredential = useAtomCommand(authEnvironment.createPairingCredential, {
    reportFailure: false,
  });
  const prepared = usePreparedConnection(environmentId);
  const connectedTarget = prepared._tag === "Some" ? prepared.value.target : null;
  const signInUrls = environmentSignInMcpUrls({
    entry: environment.entry,
    connectedTarget,
    directEndpoints: environment.serverConfig?.directEndpoints,
  });
  const unsignableUrl =
    signInUrls.length === 0
      ? environmentMcpUrl({ entry: environment.entry, connectedTarget })
      : null;
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState<AuthMcpClientAccess>("read-only");
  const [code, setCode] = useState<MintedCode | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const policy = useManagedPolicy(environmentId);
  // The server refuses codes for any level when its policy keeps remote clients out.
  const remoteDenial = managedCapabilityDenial(policy, "remoteClients", messages);
  const levelDenial = (level: AuthMcpClientAccess) =>
    remoteDenial ??
    (level === "read-only" ? undefined : managedRuntimeModeDenial(policy, level, messages));

  const mint = async () => {
    setPending(true);
    setError(null);
    const result = await createPairingCredential({
      environmentId,
      input: { label: APPROVAL_CODE_LABEL, access },
    });
    setPending(false);
    if (result._tag === "Success") {
      setCode({
        credential: result.value.credential,
        expiresAt: result.value.expiresAt.epochMilliseconds,
      });
    } else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error
          ? failure.message
          : gt`Could not get a code from ${{ environment: environment.label }}. Try again.`,
      );
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (pending) return;
        if (nextOpen) {
          setAccess("read-only");
          setCode(null);
          setError(null);
        }
        setOpen(nextOpen);
      }}
    >
      <DialogTrigger
        render={
          <Button size="xs-multiline" className="max-w-full" variant="outline">
            <PlugIcon aria-hidden />
            <T>Use in another app (MCP)</T>
          </Button>
        }
      />
      <DialogPopup className="max-w-md" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>{gt`Use Supaterm in another app (MCP)`}</DialogTitle>
          <DialogDescription>
            <T>
              Add the URL to the app, then enter the code on the sign-in page it opens. The code
              approves one sign-in at the level you pick.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {signInUrls.map((url) => (
            <CopyRow
              key={url}
              label={
                signInUrls.length === 1
                  ? "URL"
                  : isLocalLoopbackHost(new URL(url).hostname)
                    ? gt`This computer`
                    : gt`Other devices`
              }
              value={url}
            />
          ))}
          {unsignableUrl ? (
            <div className="space-y-1.5">
              <CopyRow label="URL" value={unsignableUrl} />
              <p className="text-xs text-muted-foreground">
                <T>
                  Apps can sign in only over HTTPS or on the computer running Supaterm. Turn on
                  Tailscale HTTPS to sign in from another device.
                </T>
              </p>
            </div>
          ) : null}
          <div className="space-y-2">
            <span id="mcp-approval-access-label" className="block text-sm font-medium">
              {gt`What can the app do?`}
            </span>
            <RadioGroup
              aria-labelledby="mcp-approval-access-label"
              value={access}
              onValueChange={(value) => {
                if (pending) return;
                setAccess(value as AuthMcpClientAccess);
                setCode(null);
                setError(null);
              }}
            >
              {AuthMcpClientAccess.literals.map((level) => (
                <AccessOption
                  key={level}
                  access={level}
                  selected={level === access}
                  managedReason={levelDenial(level)}
                />
              ))}
            </RadioGroup>
          </div>
          {code ? <ApprovalCode code={code} access={access} /> : null}
          <LinkedLine environment={environment} access={access} />
          {error ? <p className="text-xs text-destructive-foreground">{error}</p> : null}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button
            size="comfortable"
            variant="outline"
            disabled={pending}
            onClick={() => setOpen(false)}
          >
            <T>Done</T>
          </Button>
          <Button
            size="comfortable"
            disabled={pending || levelDenial(access) !== undefined}
            aria-busy={pending}
            onClick={() => void mint()}
          >
            {pending ? <Spinner /> : null}
            {pending ? gt`Getting code…` : code ? gt`New code` : gt`Get code`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

const levelRank = (level: AuthMcpClientAccess) => AuthMcpClientAccess.literals.indexOf(level);

/** Machines this environment links to, at the level a call forwarded there gets. */
function LinkedLine({
  environment,
  access,
}: {
  readonly environment: EnvironmentPresentation;
  readonly access: AuthMcpClientAccess;
}) {
  const gt = useGT();
  const m = useMessages();
  const offered = supportsPeerLinks(environment.serverConfig);
  const links = useEnvironmentQuery(
    offered
      ? peerLinkEnvironment.list({ environmentId: environment.environmentId, input: {} })
      : null,
  ).data?.links;
  const identities = useEnvironmentIdentities();
  if (!offered || links === undefined || links.length === 0) return null;
  const named = links.map((link) => {
    const name =
      identities.find((identity) => identity.environmentId === link.environmentId)?.label ??
      link.label;
    // A forwarded call keeps the lower of the app's level and the link's own.
    const level = levelRank(link.access) < levelRank(access) ? link.access : access;
    return `${name} · ${link.status === "expired" ? gt`Expired` : m(accessConfig[level].label)}`;
  });
  return (
    <p className="text-xs text-muted-foreground">
      {gt`Linked: ${{ environments: named.join(", ") }}`}
    </p>
  );
}

function ApprovalCode({
  code,
  access,
}: {
  readonly code: MintedCode;
  readonly access: AuthMcpClientAccess;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = useNowSecond();
  const left = Math.max(0, Math.floor((code.expiresAt - now) / 1000));
  if (left === 0)
    return (
      <p className="text-xs text-muted-foreground">
        <T>The code expired.</T>
      </p>
    );
  return (
    <div className="space-y-1.5">
      <CopyRow label={gt({ context: "approval code" })`Code`} value={code.credential} />
      <p className="text-xs text-muted-foreground">
        {gt`Approves ${{ level: m(accessConfig[access].label) }} · one use · expires ${{ minutes: Math.floor(left / 60) }}:${{ seconds: String(left % 60).padStart(2, "0") }}`}
      </p>
    </div>
  );
}

function CopyRow({ label, value }: { readonly label: string; readonly value: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    timeout: 1500,
    target: namedClipboardTarget(label),
  });
  const Icon = isCopied ? CheckIcon : CopyIcon;
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-sm">{value}</span>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={gt`Copy ${{ label }}`}
        onClick={() => copyToClipboard(value, undefined)}
      >
        <Icon className="size-3.5" />
      </Button>
    </div>
  );
}
