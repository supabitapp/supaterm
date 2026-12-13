import { managedCapabilityDenial } from "@supaterm/client-runtime/contract-labels";
import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  type AuthEnvironmentScope,
  type EnvironmentId,
  type ServerConfig,
} from "@supaterm/contracts";
import { ChevronDownIcon, SmartphoneIcon } from "@supaterm/icons";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";

import { WEBSITE_URL } from "../../branding";
import { authEnvironment } from "../../state/auth";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentSessionState } from "../../state/session";
import { CreatePairingLinkDialog } from "../settings/CreatePairingLinkDialog";
import { PairingLinkCreatedDialog } from "../settings/PairingLinkCreatedDialog";
import { isPublicRelayActive, usePublicRelayStatus } from "../settings/PublicRelaySettings";
import {
  pairingMode,
  resolvePairingShareValue,
  type DeviceInvitation,
} from "../settings/pairingUrls";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { QRCodeSvg } from "../ui/qr-code";
import { RowIcon, WelcomeSection } from "./WelcomeSection";

export function WelcomePhone({
  environmentId,
  config,
}: {
  readonly environmentId: EnvironmentId;
  readonly config: ServerConfig;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const session = useEnvironmentSessionState(environmentId);
  const scopes = !session.hasError && session.data?.authenticated ? session.data.scopes : undefined;
  if (
    !scopes?.includes(AuthAccessReadScope) ||
    !scopes.includes(AuthAccessWriteScope) ||
    managedCapabilityDenial(config.managedPolicy, "remoteClients") !== undefined
  )
    return null;

  return (
    <WelcomeSection title={gt`Phone`}>
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex min-h-10 items-center gap-3 py-1">
          <RowIcon>
            <SmartphoneIcon className="size-4" />
          </RowIcon>
          <span className="min-w-0 flex-1 text-sm font-medium text-foreground">
            <T>Connect your phone</T>
          </span>
          <CollapsibleTrigger
            render={<Button variant="ghost-muted" size="xs" />}
            aria-label={open ? gt`Hide phone setup` : gt`Set up phone`}
          >
            {open ? gt`Hide` : gt`Set up`}
            <ChevronDownIcon className={open ? "size-3.5 rotate-180" : "size-3.5"} />
          </CollapsibleTrigger>
        </div>
        <CollapsiblePanel>
          <div className="flex flex-wrap items-start gap-4 py-3 pl-8">
            <QRCodeSvg
              value={`${WEBSITE_URL}/download#mobile`}
              size={116}
              level="M"
              marginSize={4}
              title={gt`Download Supaterm for iOS or Android`}
            />
            <ol className="min-w-44 flex-1 list-decimal space-y-3 pl-4 text-sm text-muted-foreground">
              <li>
                <T>Scan with your phone camera to get Supaterm for iOS or Android.</T>
              </li>
              <li>
                {isPublicRelayActive(config.settings, config.managedPolicy) ? (
                  <>
                    <T>Choose what your phone can access, then pair it in the app.</T>
                    <div className="mt-2">
                      <PhonePairing environmentId={environmentId} scopes={scopes} />
                    </div>
                  </>
                ) : (
                  <T>
                    For direct pairing, add a device in{" "}
                    <Link className="underline" to="/settings/access">
                      Sharing &amp; access
                    </Link>
                    .
                  </T>
                )}
              </li>
            </ol>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </WelcomeSection>
  );
}

function PhonePairing({
  environmentId,
  scopes,
}: {
  readonly environmentId: EnvironmentId;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [invitation, setInvitation] = useState<DeviceInvitation | null>(null);
  const mode = pairingMode(true, usePublicRelayStatus(environmentId));
  const access = useEnvironmentQuery(
    invitation ? authEnvironment.accessChanges({ environmentId, input: null }) : null,
  );
  const snapshot =
    access.data?.type === "snapshot" && !access.error ? access.data.payload : undefined;

  return (
    <>
      <CreatePairingLinkDialog
        environmentId={environmentId}
        triggerRef={triggerRef}
        mode={mode}
        delegatableScopes={scopes}
        onCreated={setInvitation}
      />
      {invitation ? (
        <PairingLinkCreatedDialog
          key={invitation.id}
          finalFocus={triggerRef}
          expiresAt={invitation.expiresAt}
          listed={snapshot?.pairingLinks.some((link) => link.id === invitation.id)}
          redeemed={
            snapshot !== undefined &&
            invitation.subject !== undefined &&
            snapshot.clientSessions.some((client) => client.subject === invitation.subject)
          }
          result={
            invitation.kind === "words"
              ? { kind: "words", value: invitation.words, qrUrl: invitation.qrUrl }
              : resolvePairingShareValue(invitation.credential, invitation.relay?.relayEndpoint, {
                  environmentId,
                  relayUrl: invitation.relay?.relayUrl,
                  irohRelayUrls: invitation.relay?.irohRelayUrls,
                })
          }
          onClose={() => setInvitation(null)}
        />
      ) : null}
    </>
  );
}
