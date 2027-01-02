import {
  type AccessClientSession,
  type AccessPairingLink,
  accessScopeCountLabel,
  canRevokeOtherClients,
  clientSessionDetails,
  clientSessionName,
  clientSessionStatus,
  isClientSessionLive,
  isTailscaleHttpsEndpoint,
  pairingShareOptions,
  resolveCurrentOriginPairingUrl,
  resolvePairingLinkRoutes,
  selectPairingEndpoint,
  selectPairingShareOption,
} from "@supaterm/client-runtime/environment-access";
import { toServerClock } from "@supaterm/client-runtime/clock";
import { thrownErrorMessage } from "@supaterm/client-runtime/errors";
import {
  formatElapsedDurationLabel,
  formatExpiresInLabel,
} from "@supaterm/client-runtime/relative-time";
import { connectionAddressLabel } from "@supaterm/client-runtime/connection";
import { CheckIcon, PlusIcon, QrCodeIcon } from "@supaterm/icons";
import { type ReactNode, type ComponentProps, memo, useId, useState } from "react";
import type { AuthEnvironmentScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { AdvertisedEndpoint } from "@supaterm/contracts/remoteAccess";
import type { ServerSettings } from "@supaterm/contracts/settings";
import { managedCapabilityDenial } from "@supaterm/client-runtime/contract-labels";
import { useBroadcastModeEnabled } from "../../hooks/useBroadcastMode";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useInlineConfirm } from "../../hooks/useInlineConfirm";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { CopyRelayInvitation } from "./CopyRelayInvitation";
import type { CreatedInvitation } from "./createdInvitation";
import { CreatePairingLinkDialog } from "./CreatePairingLinkDialog";
import { formatAccessTimestamp } from "./ConnectionsSettings.logic";
import { useNowSecond } from "../../hooks/useNowSecond";
import {
  Dialog,
  DialogFooter,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { QRCodeSvg } from "../ui/qr-code";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Button } from "../ui/button";
import { InlineConfirmTooltip } from "../InlineConfirm";
import { Textarea } from "../ui/textarea";
import { isRelayAddress, parseRelayAddress } from "@supaterm/shared/relay/protocol";
import { buildPairingUrl, type PairingRouteHints } from "@supaterm/shared/remote";
import { ManagedControl } from "../ManagedPolicy";
import { useManagedPolicy, usePrimaryManagedPolicy } from "~/state/managedPolicy";
import { ConnectionStatusDot } from "../ConnectionStatusDot";
import { ITEM_ROW_CLASSNAME, ITEM_ROW_INNER_CLASSNAME } from "./itemRows";
import { T, useGT, useMessages, Var } from "gt-react";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** The server stamps expiry and connection times, so they are read against its clock. */
function useServerNowSecond(environmentId: EnvironmentId | null): number {
  const nowMs = useNowSecond();
  return environmentId === null ? nowMs : toServerClock(environmentId, nowMs);
}

function AccessScopeSummary({
  scopes,
  label,
}: {
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly label: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const scopeCountLabel = accessScopeCountLabel(scopes, m);

  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={250}
        closeDelay={100}
        render={
          <button
            type="button"
            aria-label={gt`${{ label }}: show ${{ scopes: scopeCountLabel }}`}
            className="-mx-0.5 cursor-help rounded-sm px-0.5 whitespace-nowrap underline decoration-border underline-offset-2 outline-none hover:text-foreground focus-visible:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        {scopeCountLabel}
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="start"
        tooltipStyle
        className="w-max max-w-80 whitespace-normal"
      >
        <p className="mb-1 font-medium">
          <T>Granted scopes</T>
        </p>
        <div className="flex flex-col gap-0.5">
          {scopes.map((scope) => (
            <code key={scope} className="font-mono text-foreground/85">
              {scope}
            </code>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function endpointRowClassName(isAvailable: boolean) {
  return cn(
    "relative first:rounded-t-xl last:rounded-b-xl px-3 py-3 sm:px-4",
    !isAvailable && "bg-muted/15",
  );
}

function RevokeButton({
  label,
  pending,
  disabled = false,
  tooltip,
  armedTooltip,
  onRevoke,
}: {
  label: string;
  pending: boolean;
  disabled?: boolean;
  tooltip: string;
  armedTooltip: string;
  onRevoke: () => void;
}) {
  const gt = useGT();
  const confirm = useInlineConfirm<"revoke">();
  const armed = confirm.armed === "revoke";
  return (
    <InlineConfirmTooltip
      armed={armed}
      tip={pending ? gt`Revoking…` : tooltip}
      armedTip={armedTooltip}
      render={
        <span className="inline-flex max-w-full">
          <Button
            size="xs-multiline"
            className="w-full"
            variant="destructive-outline"
            disabled={pending || disabled}
            {...confirm.bind("revoke", onRevoke)}
          >
            <span className="inline-grid place-items-center">
              <span className={cn("col-start-1 row-start-1", armed && "invisible")}>
                {pending ? gt`Revoking…` : label}
              </span>
              <span className={cn("col-start-1 row-start-1", !armed && "invisible")}>
                {gt`Confirm revoke`}
              </span>
            </span>
          </Button>
        </span>
      }
    />
  );
}

type PairingLinkListRowProps = {
  environmentId: EnvironmentId | null;
  relaySettings: Pick<ServerSettings, "publicRelayEnabled"> | undefined;
  pairingHints: PairingRouteHints;
  pairingLink: AccessPairingLink;
  /** The environment isn't answering, so the link may have ended since it was listed. */
  mayBeUsed?: boolean;
  invitation: CreatedInvitation | undefined;
  onShowInvitation: (id: string) => void;
  /** Whether this page is served by the environment the link pairs with. */
  servedByEnvironment: boolean;
  endpointUrl: string | null | undefined;
  endpoints: ReadonlyArray<AdvertisedEndpoint>;
  defaultEndpointKey: string | null;
  canEnableNetworkAccess: boolean;
  revokingPairingLinkId: string | null;
  onRevoke: (id: string) => void;
  canRevoke: boolean;
};

const PairingLinkListRow = memo(function PairingLinkListRow({
  environmentId,
  relaySettings,
  pairingHints: currentPairingHints,
  pairingLink,
  mayBeUsed = false,
  invitation,
  onShowInvitation,
  servedByEnvironment,
  endpointUrl,
  endpoints: advertisedEndpoints,
  defaultEndpointKey,
  canEnableNetworkAccess,
  revokingPairingLinkId,
  onRevoke,
  canRevoke,
}: PairingLinkListRowProps) {
  const messages = useMessages();
  const gt = useGT();
  const words = invitation?.kind === "words" ? invitation : undefined;
  const credential = invitation?.credential;
  const { endpoints, pairingHints } = resolvePairingLinkRoutes(
    advertisedEndpoints,
    { ...currentPairingHints, fleet: invitation?.fleet },
    invitation?.kind === "credential" ? invitation.relay : undefined,
    relaySettings,
  );
  const nowMs = useServerNowSecond(environmentId);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const expiresAtMs = new Date(pairingLink.expiresAt).getTime();
  const [isRevealDialogOpen, setIsRevealDialogOpen] = useState(false);
  const [isQrPanelOpen, setIsQrPanelOpen] = useState(false);
  const [qrEndpointId, setQrEndpointId] = useState<string | null>(null);
  const qrPanelId = useId();

  const currentOriginPairingUrl = credential
    ? resolveCurrentOriginPairingUrl(credential, pairingHints, window.location.href)
    : null;
  const endpointPairingUrl = (() => {
    const endpoint = selectPairingEndpoint(endpoints, defaultEndpointKey);
    return endpoint && credential
      ? buildPairingUrl(endpoint.httpBaseUrl, credential, pairingHints)
      : null;
  })();
  const endpointCopyOptions = credential
    ? pairingShareOptions({ endpoints, credential, pairingHints }, messages)
    : [];
  const shareablePairingUrl =
    endpointPairingUrl ??
    (credential && endpointUrl != null && endpointUrl !== ""
      ? buildPairingUrl(endpointUrl, credential, pairingHints)
      : servedByEnvironment
        ? currentOriginPairingUrl
        : null);
  const [failedCopyValue, setFailedCopyValue] = useState<string | null>(null);
  const revealValue =
    failedCopyValue ??
    (shareablePairingUrl && !parseRelayAddress(shareablePairingUrl)
      ? shareablePairingUrl
      : credential) ??
    "";
  const isRevealValueUrl = revealValue !== credential;
  const isRevealValueQrShareable =
    endpointCopyOptions.find((option) => option.url === revealValue)?.qrShareable ?? true;
  const canCopyToClipboard =
    typeof window !== "undefined" &&
    window.isSecureContext &&
    navigator.clipboard?.writeText != null;

  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<{
    value: string;
    kind: "code" | "link";
  }>({
    onCopy: ({ value }) => setCopiedValue(value),
    onError: (error, { value, kind }) => {
      // Captured per attempt so concurrent copies cannot make the dialog
      // reveal a different value than the one that failed.
      setFailedCopyValue(value);
      setIsRevealDialogOpen(true);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: canCopyToClipboard
            ? kind === "link"
              ? gt`Could not copy pairing URL`
              : gt`Could not copy pairing code`
            : gt`Clipboard copy unavailable`,
          description: canCopyToClipboard
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : gt`Showing the full value instead.`,
        }),
      );
    },
  });

  const copyPairingValue = (value: string, kind: "code" | "link") => {
    copyToClipboard(value, { value, kind });
  };

  const handleCopyCode = () => {
    if (credential) copyPairingValue(credential, "code");
  };
  const isCodeCopied = isCopied && copiedValue === credential;

  const expiresAbsolute = formatAccessTimestamp(pairingLink.expiresAt, timestampFormat);

  const primaryLabel = pairingLink.label ?? gt`Pairing link`;
  const selectedQrOption = selectPairingShareOption(
    endpointCopyOptions,
    qrEndpointId,
    defaultEndpointKey,
  );
  const relayInvitation =
    words !== undefined ||
    (shareablePairingUrl !== null && parseRelayAddress(shareablePairingUrl) !== null);
  const qrPairingUrl = selectedQrOption?.url ?? (relayInvitation ? null : shareablePairingUrl);
  const isLinkCopied = isCopied && copiedValue === qrPairingUrl;
  const canRenderQrForSelection = selectedQrOption?.qrShareable ?? true;
  if (expiresAtMs <= nowMs) {
    return null;
  }

  return (
    <div className={ITEM_ROW_CLASSNAME}>
      <div className={ITEM_ROW_INNER_CLASSNAME}>
        <div className="flex min-w-0 flex-1 gap-3">
          <div className="flex h-5 items-center">
            <ConnectionStatusDot
              tooltipText={gt`Link created at ${{ time: formatAccessTimestamp(pairingLink.createdAt, timestampFormat) }}`}
              dotClassName="bg-warning"
            />
          </div>
          <div data-broadcast-private className="min-w-0 space-y-1">
            <h3
              data-broadcast-private
              className="text-sm font-medium text-foreground wrap-anywhere"
            >
              {primaryLabel}
            </h3>
            <p className="text-xs text-muted-foreground tabular-nums">
              <SharedTooltipTrigger render={<span />} label={expiresAbsolute}>
                {formatExpiresInLabel(pairingLink.expiresAt, nowMs, messages)}
              </SharedTooltipTrigger>
              <span aria-hidden> · </span>
              <AccessScopeSummary scopes={pairingLink.scopes} label={gt`Pairing link scopes`} />
            </p>
            {mayBeUsed ? (
              <p className="text-xs text-muted-foreground">{gt`It may have been used already. This connection can't tell.`}</p>
            ) : null}
            {!invitation ? (
              <p className="text-2xs text-muted-foreground/70">
                <T>Create a new link to share from this client.</T>
              </p>
            ) : !words && shareablePairingUrl === null ? (
              <p className="text-2xs text-muted-foreground/70">
                {canEnableNetworkAccess ? (
                  <T>
                    Network access is off, so this link has no QR code. To pair over your local
                    network, turn on Network access in Sharing &amp; access. After{" "}
                    <Var>Supaterm</Var> restarts, create a new link.
                  </T>
                ) : (
                  <T>
                    Copy the token and pair from another client using this backend&apos;s reachable
                    host.
                  </T>
                )}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 ps-6 sm:w-auto sm:justify-end sm:ps-0">
          {relayInvitation ? (
            <Button size="xs" variant="outline" onClick={() => onShowInvitation(pairingLink.id)}>
              <QrCodeIcon aria-hidden />
              <T>Share</T>
            </Button>
          ) : null}
          {words ? (
            <CopyRelayInvitation
              value={words.qrUrl}
              size="xs"
              variant="outline"
              label={gt`Copy for Supaterm`}
            />
          ) : null}
          {qrPairingUrl && (canCopyToClipboard || relayInvitation) ? (
            <Button
              size="xs"
              variant="outline"
              aria-expanded={isQrPanelOpen}
              aria-controls={qrPanelId}
              onClick={() => setIsQrPanelOpen((open) => !open)}
            >
              <QrCodeIcon aria-hidden />
              {relayInvitation ? gt`Other addresses` : gt`Share`}
            </Button>
          ) : null}
          <Dialog
            open={credential !== undefined && isRevealDialogOpen}
            onOpenChange={(open) => {
              setIsRevealDialogOpen(open);
              if (!open) setFailedCopyValue(null);
            }}
          >
            {!credential ? null : canCopyToClipboard ? (
              qrPairingUrl ? null : (
                <Button size="xs" variant="outline" onClick={handleCopyCode}>
                  {isCodeCopied ? <CheckIcon aria-hidden /> : null}
                  {isCodeCopied ? gt`Copied` : gt`Copy code`}
                </Button>
              )
            ) : (
              <DialogTrigger render={<Button size="xs" variant="outline" />}>
                {qrPairingUrl ? gt`Show link` : gt`Show code`}
              </DialogTrigger>
            )}
            <DialogPopup className="max-w-md">
              <DialogHeader>
                <DialogTitle>{isRevealValueUrl ? gt`Pairing link` : gt`Pairing code`}</DialogTitle>
                <DialogDescription>
                  {isRevealValueUrl
                    ? gt`Clipboard copy is unavailable here. Open or manually copy this full pairing URL on the device you want to connect.`
                    : gt`Clipboard copy is unavailable here. Manually copy this code into another client.`}
                </DialogDescription>
              </DialogHeader>
              <DialogPanel>
                <Textarea
                  data-broadcast-field
                  readOnly
                  value={revealValue}
                  rows={isRevealValueUrl ? 4 : 3}
                  onFocus={(event) => event.currentTarget.select()}
                  onClick={(event) => event.currentTarget.select()}
                />
                {isRevealValueUrl && isRevealValueQrShareable ? (
                  <div className="flex justify-center rounded-xl border border-border/60 bg-muted/30 p-4">
                    <QRCodeSvg
                      value={revealValue}
                      size={132}
                      level="M"
                      marginSize={2}
                      title={gt`Pairing link. Scan to open on another device`}
                    />
                  </div>
                ) : null}
              </DialogPanel>
              <DialogFooter variant="bare">
                <Button variant="outline" onClick={() => setIsRevealDialogOpen(false)}>
                  <T>Done</T>
                </Button>
                {canCopyToClipboard ? (
                  <Button variant="outline" onClick={handleCopyCode}>
                    {isCodeCopied ? <CheckIcon aria-hidden /> : null}
                    {isCodeCopied ? gt`Copied` : gt`Copy code`}
                  </Button>
                ) : null}
              </DialogFooter>
            </DialogPopup>
          </Dialog>
          <div className="flex max-w-full sm:ms-2">
            <RevokeButton
              label={gt`Revoke`}
              disabled={!canRevoke}
              pending={revokingPairingLinkId === pairingLink.id}
              tooltip={gt`Revoke this pairing link`}
              armedTooltip={gt`Click again to revoke this link. It can no longer be used to pair.`}
              onRevoke={() => onRevoke(pairingLink.id)}
            />
          </div>
        </div>
      </div>
      {isQrPanelOpen && qrPairingUrl !== null ? (
        <div
          id={qrPanelId}
          className="mt-3 flex flex-col gap-4 border-t border-border/50 pt-3 sm:flex-row sm:items-start sm:justify-between"
        >
          <div className="min-w-0 flex-1 space-y-3">
            {endpointCopyOptions.length > 1 ? (
              <div
                className="space-y-1.5"
                role="radiogroup"
                aria-label={gt`Endpoint the pairing QR code and URL use`}
              >
                <p className="text-2xs text-muted-foreground/70">
                  <T>Reach this machine via</T>
                </p>
                {endpointCopyOptions.map((option) => {
                  const isSelected = option.id === selectedQrOption?.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      className={cn(
                        "flex w-full flex-wrap items-baseline gap-x-2 rounded-lg border px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-dashed forced-colors:focus-visible:-outline-offset-2 forced-colors:aria-checked:focus-visible:outline-4 forced-colors:aria-checked:focus-visible:outline-double forced-colors:aria-checked:focus-visible:-outline-offset-4",
                        isSelected
                          ? "border-foreground/60 bg-muted/30 forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
                          : "border-border/50 hover:bg-muted/20",
                      )}
                      onClick={() => setQrEndpointId(option.id)}
                    >
                      <span
                        className={cn(
                          "text-xs font-medium",
                          isSelected ? "text-foreground" : "text-muted-foreground",
                        )}
                      >
                        {option.label}
                      </span>
                      <span className="min-w-0 text-2xs text-muted-foreground/70">
                        {option.detail}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
            <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/30 px-2.5 py-1.5">
              <SharedTooltipTrigger
                render={
                  <code
                    data-broadcast-private
                    className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground"
                  >
                    {qrPairingUrl}
                  </code>
                }
                label={qrPairingUrl}
              />
              <Button
                size="xs"
                variant="ghost"
                className="shrink-0"
                onClick={() => copyPairingValue(qrPairingUrl, "link")}
              >
                {isLinkCopied ? <CheckIcon aria-hidden /> : null}
                {isLinkCopied ? gt`Copied` : gt`Copy link`}
              </Button>
            </div>
            <Button size="xs" variant="ghost" onClick={handleCopyCode}>
              {isCodeCopied ? <CheckIcon aria-hidden /> : null}
              {isCodeCopied ? gt`Copied` : gt`Copy code only`}
            </Button>
          </div>
          {canRenderQrForSelection ? (
            <div className="w-fit shrink-0 self-center rounded-xl bg-white p-3 sm:self-start">
              <QRCodeSvg
                value={qrPairingUrl}
                size={168}
                level="M"
                marginSize={1}
                title={gt`Pairing link. Scan to open on another device`}
              />
            </div>
          ) : (
            <div className="flex size-[192px] shrink-0 items-center justify-center self-center rounded-xl border border-border/50 p-4 sm:self-start">
              <p className="text-center text-2xs text-muted-foreground/70">
                <T>
                  No QR for this endpoint. Another device scanning a loopback link would dial
                  itself; copy the URL for use on this machine instead.
                </T>
              </p>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
});

function ConnectedDurationTooltip({
  environmentId,
  lastConnectedAt,
}: {
  environmentId: EnvironmentId | null;
  lastConnectedAt: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = useServerNowSecond(environmentId);
  return gt`Connected for ${{ duration: formatElapsedDurationLabel(lastConnectedAt, nowMs, m) }}`;
}

type ConnectedClientListRowProps = {
  environmentId: EnvironmentId | null;
  clientSession: AccessClientSession;
  revokingClientSessionId: string | null;
  onRevokeSession: (sessionId: AccessClientSession["sessionId"]) => void;
  canRevoke: boolean;
  /** It signed in through the fleet, so a revoke here ends its access to this computer alone. */
  throughFleet: boolean;
};

function ClientMark({ children }: { readonly children: ReactNode }) {
  return (
    <span className="shrink-0 whitespace-nowrap text-3xs text-muted-foreground/80 rounded-md border border-border/50 bg-muted/50 px-1 py-0.5">
      {children}
    </span>
  );
}

const ConnectedClientListRow = memo(function ConnectedClientListRow({
  environmentId,
  clientSession,
  throughFleet,
  revokingClientSessionId,
  onRevokeSession,
  canRevoke,
}: ConnectedClientListRowProps) {
  const m = useMessages();
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const isLive = isClientSessionLive(clientSession);
  const lastConnectedAt = clientSession.lastConnectedAt;
  const statusLabel = clientSessionStatus(
    clientSession,
    (time) => formatAccessTimestamp(time, timestampFormat),
    m,
  );
  const deviceInfoBits = clientSessionDetails(clientSession, m);
  const primaryLabel = clientSessionName(clientSession);

  return (
    <div className={ITEM_ROW_CLASSNAME}>
      <div className={ITEM_ROW_INNER_CLASSNAME}>
        <div className="flex min-w-0 flex-1 gap-3">
          <div className="flex h-5 items-center">
            <ConnectionStatusDot
              tooltipText={statusLabel}
              tooltipContent={
                isLive && lastConnectedAt ? (
                  <ConnectedDurationTooltip
                    environmentId={environmentId}
                    lastConnectedAt={lastConnectedAt}
                  />
                ) : null
              }
              dotClassName={isLive ? "bg-success" : "bg-muted-foreground/30"}
            />
          </div>
          <div data-broadcast-private className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <h3
                data-broadcast-private
                className="min-w-0 text-sm font-medium text-foreground wrap-anywhere"
              >
                {primaryLabel}
              </h3>
              {clientSession.current ? (
                <ClientMark>
                  <T>This device</T>
                </ClientMark>
              ) : null}
              {throughFleet ? (
                <ClientMark>
                  <T context="mark on a computer that is reached through the user's fleet">Fleet</T>
                </ClientMark>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground wrap-anywhere">
              {deviceInfoBits.length > 0 ? (
                <>
                  {deviceInfoBits.join(" · ")}
                  <span aria-hidden> · </span>
                </>
              ) : null}
              <AccessScopeSummary scopes={clientSession.scopes} label={gt`Client scopes`} />
            </p>
          </div>
        </div>
        {!clientSession.current ? (
          <div className="shrink-0 ps-6 sm:ps-0">
            <RevokeButton
              label={gt`Revoke`}
              disabled={!canRevoke}
              pending={revokingClientSessionId === clientSession.sessionId}
              tooltip={gt`Revoke this client's access`}
              armedTooltip={
                throughFleet
                  ? gt`Click again to revoke ${{ client: primaryLabel }} on this computer only. To take it off every computer, use Settings → Environments → Fleet.`
                  : gt`Click again to revoke ${{ client: primaryLabel }}. Paired devices need a new link to reconnect.`
              }
              onRevoke={() => onRevokeSession(clientSession.sessionId)}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
});

export function AddDeviceButton(props: ComponentProps<typeof CreatePairingLinkDialog>) {
  const messages = useMessages();
  const denial = managedCapabilityDenial(
    useManagedPolicy(props.environmentId),
    "remoteClients",
    messages,
  );
  return denial !== undefined ? (
    <ManagedControl reason={denial}>
      <Button size="sm" disabled>
        <PlusIcon aria-hidden />
        <T>Pair a device</T>
      </Button>
    </ManagedControl>
  ) : (
    <CreatePairingLinkDialog {...props} />
  );
}

export function RevokeOtherClientsButton({
  clientSessions,
  isRevokingOtherClients,
  onRevokeOtherClients,
}: {
  clientSessions: ReadonlyArray<AccessClientSession> | null;
  isRevokingOtherClients: boolean;
  onRevokeOtherClients: () => void;
}) {
  const gt = useGT();
  if (!canRevokeOtherClients(clientSessions)) return null;
  return (
    <div className="flex justify-end px-3 py-2 sm:px-4">
      <RevokeButton
        label={gt`Revoke others`}
        pending={isRevokingOtherClients}
        tooltip={gt`Revoke access for every client except this one`}
        armedTooltip={gt`Click again to revoke every other client. Paired devices need a new link to reconnect.`}
        onRevoke={onRevokeOtherClients}
      />
    </div>
  );
}

type PairingClientsListProps = {
  canEnableNetworkAccess?: boolean;
  environmentId: EnvironmentId | null;
  relaySettings: Pick<ServerSettings, "publicRelayEnabled"> | undefined;
  pairingHints: PairingRouteHints;
  servedByEnvironment: boolean;
  endpointUrl: string | null | undefined;
  endpoints: ReadonlyArray<AdvertisedEndpoint>;
  defaultEndpointKey: string | null;
  isLoading: boolean;
  mayBeUsed?: boolean;
  pairingLinks: ReadonlyArray<AccessPairingLink>;
  invitations: ReadonlyMap<string, CreatedInvitation>;
  onShowInvitation: (id: string) => void;
  clientSessions: ReadonlyArray<AccessClientSession>;
  /** The sessions that came through the fleet. */
  fleetSessionIds: ReadonlySet<AccessClientSession["sessionId"]>;
  revokingPairingLinkId: string | null;
  revokingClientSessionId: string | null;
  onRevokePairingLink: (id: string) => void;
  onRevokeClientSession: (sessionId: AccessClientSession["sessionId"]) => void;
  canRevoke: boolean;
};

export const PairingClientsList = memo(function PairingClientsList({
  canEnableNetworkAccess = false,
  environmentId,
  relaySettings,
  pairingHints,
  servedByEnvironment,
  endpointUrl,
  endpoints,
  defaultEndpointKey,
  isLoading,
  mayBeUsed = false,
  pairingLinks,
  invitations,
  onShowInvitation,
  clientSessions,
  fleetSessionIds,
  revokingPairingLinkId,
  revokingClientSessionId,
  onRevokePairingLink,
  onRevokeClientSession,
  canRevoke,
}: PairingClientsListProps) {
  const broadcasting = useBroadcastModeEnabled();
  const canRevokeRow = canRevoke && !broadcasting;
  return (
    <>
      {pairingLinks.map((pairingLink) => (
        <PairingLinkListRow
          canEnableNetworkAccess={canEnableNetworkAccess}
          environmentId={environmentId}
          relaySettings={relaySettings}
          pairingHints={pairingHints}
          key={pairingLink.id}
          pairingLink={pairingLink}
          mayBeUsed={mayBeUsed}
          invitation={invitations.get(pairingLink.id)}
          onShowInvitation={onShowInvitation}
          servedByEnvironment={servedByEnvironment}
          endpointUrl={endpointUrl}
          endpoints={endpoints}
          defaultEndpointKey={defaultEndpointKey}
          revokingPairingLinkId={revokingPairingLinkId}
          onRevoke={onRevokePairingLink}
          canRevoke={canRevokeRow}
        />
      ))}

      {clientSessions.map((clientSession) => (
        <ConnectedClientListRow
          environmentId={environmentId}
          key={clientSession.sessionId}
          clientSession={clientSession}
          throughFleet={fleetSessionIds.has(clientSession.sessionId)}
          revokingClientSessionId={revokingClientSessionId}
          onRevokeSession={onRevokeClientSession}
          canRevoke={canRevokeRow}
        />
      ))}

      {pairingLinks.length === 0 && clientSessions.length === 0 && !isLoading ? (
        <div className={ITEM_ROW_CLASSNAME}>
          <p className="text-xs text-muted-foreground/60">
            <T>No pairing links or client sessions.</T>
          </p>
        </div>
      ) : null}
    </>
  );
});

type AdvertisedEndpointListRowProps = {
  endpoint: AdvertisedEndpoint;
  isDefault: boolean;
  onSetDefault: (endpoint: AdvertisedEndpoint) => void;
  onSetupTailscaleServe: () => void;
  onDisableTailscaleServe: () => void;
  isUpdatingTailscaleServe: boolean;
};

export const AdvertisedEndpointListRow = memo(function AdvertisedEndpointListRow({
  endpoint,
  isDefault,
  onSetDefault,
  onSetupTailscaleServe,
  onDisableTailscaleServe,
  isUpdatingTailscaleServe,
}: AdvertisedEndpointListRowProps) {
  const gt = useGT();
  const messages = useMessages();
  const isAvailable = endpoint.status === "available";
  const needsTailscaleSetup = isTailscaleHttpsEndpoint(endpoint) && endpoint.status !== "available";
  const canDisableTailscaleServe =
    isTailscaleHttpsEndpoint(endpoint) && endpoint.status === "available";
  const shouldShowEndpointUrl = !needsTailscaleSetup && !isRelayAddress(endpoint.httpBaseUrl);
  // These rows belong to this desktop's own backend, whose policy the primary environment reports.
  const remoteDenial = managedCapabilityDenial(
    usePrimaryManagedPolicy(),
    "remoteClients",
    messages,
  );
  return (
    <div className={endpointRowClassName(isAvailable)}>
      {isDefault ? (
        <span className="absolute inset-y-2 left-0 w-1 rounded-r-full bg-primary" aria-hidden />
      ) : null}
      <div className="flex min-h-7 min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <div className="flex min-h-7 min-w-0 flex-1 items-center gap-3">
          <h3 className="shrink-0 text-sm leading-5 font-medium text-foreground">
            {endpoint.label}
          </h3>
          {shouldShowEndpointUrl ? (
            <SharedTooltipTrigger
              render={
                <p className="min-w-0 truncate text-xs leading-5 text-muted-foreground">
                  {endpoint.httpBaseUrl}
                </p>
              }
              label={endpoint.httpBaseUrl}
            />
          ) : null}
          {!isAvailable ? (
            <span className="inline-flex h-6 shrink-0 items-center rounded-md border border-border/70 px-1.5 text-3xs text-muted-foreground">
              <T>Setup required</T>
            </span>
          ) : null}
        </div>
        <div className="ml-auto flex min-h-7 shrink-0 items-center justify-end gap-2">
          {isDefault ? (
            <span className="inline-flex h-6 items-center rounded-md border border-primary/30 bg-primary/10 px-1.5 text-3xs text-primary">
              {gt({ context: "default endpoint badge" })`Default`}
            </span>
          ) : null}
          {needsTailscaleSetup ? (
            <ManagedControl reason={remoteDenial}>
              <Button
                size="xs"
                variant="outline"
                onClick={onSetupTailscaleServe}
                disabled={isUpdatingTailscaleServe || remoteDenial !== undefined}
              >
                {isUpdatingTailscaleServe ? gt`Restarting…` : gt({ context: "verb" })`Setup`}
              </Button>
            </ManagedControl>
          ) : null}
          {canDisableTailscaleServe ? (
            <Button
              size="xs"
              variant="destructive-outline"
              onClick={onDisableTailscaleServe}
              disabled={isUpdatingTailscaleServe}
            >
              {isUpdatingTailscaleServe ? gt`Restarting…` : gt`Disable`}
            </Button>
          ) : null}
          {!needsTailscaleSetup && !isDefault ? (
            <Button size="xs" variant="outline" onClick={() => onSetDefault(endpoint)}>
              <T>Set as default</T>
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
});

export function NetworkAccessDescription({
  endpoint,
  hiddenEndpointCount,
  expanded,
  onToggleExpanded,
  fallback,
}: {
  endpoint: AdvertisedEndpoint | null;
  hiddenEndpointCount: number;
  expanded: boolean;
  onToggleExpanded: () => void;
  fallback: ReactNode;
}) {
  const gt = useGT();
  if (!endpoint) {
    return fallback;
  }

  const summary = (
    <>
      <span className="min-w-0 truncate">{connectionAddressLabel(endpoint.httpBaseUrl)}</span>
      {hiddenEndpointCount > 0 ? (
        <span className="shrink-0 text-xs font-medium">
          {expanded ? gt`Hide` : `+${hiddenEndpointCount}`}
        </span>
      ) : null}
    </>
  );

  return (
    <span className="inline-flex min-w-0 max-w-full items-baseline gap-1">
      <span className="shrink-0">
        <T>Reachable at</T>
      </span>
      {hiddenEndpointCount > 0 ? (
        <button
          type="button"
          className="inline-flex min-w-0 max-w-full items-baseline gap-2 border-b border-dotted border-muted-foreground/60 text-left text-muted-foreground underline-offset-4 hover:border-foreground hover:text-foreground"
          onClick={onToggleExpanded}
          aria-expanded={expanded}
        >
          {summary}
        </button>
      ) : (
        <span className="inline-flex min-w-0 max-w-full items-baseline gap-2">{summary}</span>
      )}
    </span>
  );
}
