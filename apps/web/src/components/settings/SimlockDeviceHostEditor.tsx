import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useId, useState, type ReactNode } from "react";
import {
  isSecretReference,
  type EnvironmentId,
  type SettingsSecretValue,
  type SimlockDeviceHostConfig,
} from "@supaterm/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { XIcon } from "@supaterm/icons";
import { T, useGT, useMessages } from "gt-react";

import { deviceSimlockIdentityCheck } from "../../state/device";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { formatEnvironmentQueryError } from "../../state/query";

import { Button } from "../ui/button";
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
import { Spinner } from "../ui/spinner";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import {
  planSimlockDeviceHostSave,
  simlockTokenForGateway,
  simlockGatewayOrigin,
  type SimlockHostEnvironment,
  type SimlockHostPatch,
  type SimlockTokenEntry,
} from "./simlockDeviceHostsSettings.logic";

const machineGatewaysAtom = environmentAtomList("web-simlock-machine-gateways", (environmentId) =>
  deviceSimlockIdentityCheck({ environmentId, input: {} }),
);

const NO_CHECK = Atom.make(AsyncResult.initial()).pipe(Atom.withLabel("simlock-identity:none"));

export function SimlockDeviceHostEditor(props: {
  host: SimlockDeviceHostConfig;
  isNew: boolean;
  removed: boolean;
  environments: ReadonlyArray<SimlockHostEnvironment>;
  busy: boolean;
  onSave: (patches: ReadonlyArray<SimlockHostPatch>) => void;
  onClose: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const [draft, setDraft] = useState(props.host);
  const [editedUrl, setEditedUrl] = useState<string | null>(null);
  const machineGateways = useAtomValue(
    machineGatewaysAtom(
      environmentIdsKey(
        props.isNew ? props.environments.map((environment) => environment.environmentId) : [],
      ),
    ),
  );
  const detectedUrl = machineGateways
    .map((result) => Option.getOrUndefined(AsyncResult.value(result))?.gatewayUrl)
    .find(Boolean);
  const gatewayUrl = editedUrl ?? (draft.gatewayUrl || detectedUrl || "");
  const [tokens, setTokens] = useState<ReadonlyMap<EnvironmentId, SimlockTokenEntry>>(new Map());
  const next: SimlockDeviceHostConfig = {
    ...draft,
    label: draft.label.trim(),
    gatewayUrl: gatewayUrl.trim(),
  };
  const [invalidTokens, setInvalidTokens] = useState<ReadonlySet<EnvironmentId>>(new Set());
  const plan = planSimlockDeviceHostSave(props.environments, next, tokens, messages);
  const origin = simlockGatewayOrigin(next.gatewayUrl);
  const problem = props.removed
    ? gt`This device host no longer exists.`
    : "problem" in plan
      ? plan.problem
      : invalidTokens.size > 0
        ? gt`Enter a valid secret reference.`
        : null;
  const several = props.environments.length > 1;

  const limit = (
    field: "maxLeases" | "maxLeaseMinutes",
    label: string,
    min: number,
    max: number,
  ) => (
    <label className="block space-y-1.5">
      <span>{label}</span>
      <Input
        type="number"
        min={min}
        max={max}
        value={Number.isNaN(draft[field]) ? "" : draft[field]}
        disabled={props.busy}
        onChange={(event) => {
          const value = event.target.valueAsNumber;
          setDraft((current) => ({ ...current, [field]: value }));
        }}
      />
    </label>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !props.busy) props.onClose();
      }}
    >
      <DialogPopup showCloseButton={!props.busy}>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if ("patches" in plan && problem === null && !props.busy) props.onSave(plan.patches);
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.isNew ? gt`Add Simlock host` : gt`Edit Simlock host`}</DialogTitle>
            <DialogDescription>
              {several
                ? gt`Each selected environment's server leases devices from your Simlock gateway with its own agent token, and releases them when they close.`
                : gt`The environment's server leases devices from your Simlock gateway and releases them when they close.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <label className="block space-y-1.5 text-sm">
              <span>
                <T>Name</T>
              </span>
              <Input
                autoFocus
                required
                value={draft.label}
                disabled={props.busy}
                onChange={(event) => {
                  const label = event.target.value;
                  setDraft((current) => ({ ...current, label }));
                }}
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              <span>
                <T>Gateway URL</T>
              </span>
              <Input
                required
                type="url"
                placeholder="https://gateway.example.ts.net:4700"
                value={gatewayUrl}
                disabled={props.busy}
                onChange={(event) => {
                  setEditedUrl(event.target.value);
                  if (simlockGatewayOrigin(event.target.value.trim()) !== origin)
                    setInvalidTokens(new Set());
                }}
              />
            </label>
            <div className="space-y-3">
              {props.environments.map((environment) => (
                <SimlockTokenField
                  key={`${environment.environmentId}:${origin}`}
                  environmentId={environment.environmentId}
                  hostId={props.isNew ? null : props.host.id}
                  gatewayUrl={origin}
                  label={
                    several ? gt`Agent token · ${{ label: environment.label }}` : gt`Agent token`
                  }
                  {...simlockTokenForGateway(
                    environment,
                    next.id,
                    origin,
                    tokens.get(environment.environmentId),
                  )}
                  busy={props.busy}
                  onChange={(token) =>
                    setTokens((current) => new Map(current).set(environment.environmentId, token))
                  }
                  onValidityChange={(valid) =>
                    setInvalidTokens((current) => {
                      const nextInvalid = new Set(current);
                      if (valid) nextInvalid.delete(environment.environmentId);
                      else nextInvalid.add(environment.environmentId);
                      return nextInvalid;
                    })
                  }
                />
              ))}
              <p className="text-xs text-muted-foreground">
                {several ? (
                  <T>
                    Leases, drives, and streams devices. Create one per environment with{" "}
                    <code>simlock --gateway token create --role agent</code>, or leave it blank to
                    add it later. A blank token uses the machine's{" "}
                    <code>AGENT_DEVICE_DAEMON_AUTH_TOKEN</code> when its{" "}
                    <code>AGENT_DEVICE_DAEMON_BASE_URL</code> is this gateway.
                  </T>
                ) : (
                  <T>
                    Leases, drives, and streams devices. Create one with{" "}
                    <code>simlock --gateway token create --role agent</code>, or leave it blank to
                    add it later. A blank token uses the machine's{" "}
                    <code>AGENT_DEVICE_DAEMON_AUTH_TOKEN</code> when its{" "}
                    <code>AGENT_DEVICE_DAEMON_BASE_URL</code> is this gateway.
                  </T>
                )}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              {limit("maxLeases", gt`Devices at once`, 1, 20)}
              {limit("maxLeaseMinutes", gt`Lease minutes`, 5, 240)}
            </div>
            <p className="text-xs text-muted-foreground">
              {props.isNew
                ? gt`A lease ends after the lease minutes even while in use.`
                : gt`A lease ends after the lease minutes even while in use. Saving restarts this host, which releases its devices.`}
            </p>
            {problem === null || !gatewayUrl ? null : (
              <p className="text-xs text-destructive" role="alert">
                {problem}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={props.busy} onClick={props.onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={props.busy || problem !== null}>
              {props.busy ? <Spinner size="xs" /> : null} <T>Save host</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function SimlockTokenField(props: {
  environmentId: EnvironmentId;
  hostId: string | null;
  gatewayUrl: string | null;
  label: ReactNode;
  token: SimlockTokenEntry;
  saved: SettingsSecretValue;
  busy: boolean;
  onChange: (token: SimlockTokenEntry) => void;
  onValidityChange: (valid: boolean) => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const id = useId();
  const sources = useSecretSources(props.environmentId);
  const [inputKey, setInputKey] = useState(0);
  const [checking, setChecking] = useState(props.token.kind === "saved");
  const savedLiteral = typeof props.saved === "string" && props.saved !== "";
  const entered =
    props.token.kind !== "new"
      ? ""
      : typeof props.token.value === "string"
        ? props.token.value.trim()
        : props.token.value;
  const change = (value: SettingsSecretValue | undefined) => {
    if (!props.gatewayUrl) return;
    setChecking(false);
    props.onChange(
      value
        ? { kind: "new", value, origin: props.gatewayUrl }
        : savedLiteral
          ? { kind: "saved" }
          : { kind: "cleared" },
    );
  };
  const identityAtom =
    !checking || props.gatewayUrl === null
      ? NO_CHECK
      : deviceSimlockIdentityCheck({
          environmentId: props.environmentId,
          input: {
            gatewayUrl: props.gatewayUrl,
            ...(entered
              ? { agentToken: entered }
              : props.token.kind === "saved" && props.hostId !== null
                ? { hostId: props.hostId }
                : {}),
          },
        });
  const check = useAtomValue(identityAtom);
  const refresh = useAtomRefresh(identityAtom);
  const identity = AsyncResult.isSuccess(check) ? check.value : null;
  const status =
    !checking || props.gatewayUrl === null ? null : check._tag === "Initial" || check.waiting ? (
      <span className="text-muted-foreground">
        <T>Checking…</T>
      </span>
    ) : identity ? (
      <span className="text-muted-foreground">
        {identity.tokenSource === "env"
          ? gt`Using this machine's agent-device token (${{ signedInAs: identity.signedInAs }}).`
          : gt`Accepted as ${{ signedInAs: identity.signedInAs }}.`}
      </span>
    ) : AsyncResult.isFailure(check) ? (
      <span
        className={props.token.kind === "cleared" ? "text-muted-foreground" : "text-destructive"}
      >
        {formatEnvironmentQueryError(check.cause, m)}
      </span>
    ) : null;
  return (
    <div className="space-y-1.5 text-sm">
      <label htmlFor={id} className="block">
        {props.label}
      </label>
      <div className="flex items-center gap-2">
        <SecretSourceInput
          key={inputKey}
          id={id}
          aria-label={gt`Agent token`}
          environmentId={props.environmentId}
          className="min-w-0 flex-1"
          configured={props.token.kind === "saved" && typeof props.saved === "string"}
          value={
            props.token.kind === "new"
              ? props.token.value
              : props.token.kind === "saved" && isSecretReference(props.saved)
                ? props.saved
                : ""
          }
          sources={sources}
          onValidityChange={props.onValidityChange}
          onSecretChange={change}
          disabled={props.busy || !props.gatewayUrl}
          onChange={(event) => change(event.target.value)}
        />
        {props.token.kind !== "cleared" ? (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost-destructive"
            aria-label={gt`Clear agent token`}
            disabled={props.busy}
            onClick={() => {
              setChecking(false);
              props.onChange({ kind: "cleared" });
              props.onValidityChange(true);
              setInputKey((key) => key + 1);
            }}
          >
            <XIcon className="size-3.5" />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={props.busy || !props.gatewayUrl || (checking && check.waiting)}
          onClick={() => (checking ? refresh() : setChecking(true))}
        >
          <T>Test connection</T>
        </Button>
      </div>
      {status ? <p className="text-xs">{status}</p> : null}
    </div>
  );
}
