import { managedCapabilityDenial } from "@supaterm/client-runtime/contract-labels";
import {
  AuthAccessReadScope,
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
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
  invitationDetails,
  pairingMode,
  resolvePairingShareValue,
  type DeviceInvitation,
} from "../settings/pairingUrls";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { QRCodeSvg } from "../ui/qr-code";
import { RowIcon, WelcomeSection } from "./WelcomeSection";

const mobileDownloadUrl = `${WEBSITE_URL}/download#mobile`;

export function WelcomePhone({
  environmentId,
  config,
  projectsOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly config: ServerConfig;
  readonly projectsOpen: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const downloadLabel = gt`Download Supaterm for iOS or Android`;
  const session = useEnvironmentSessionState(environmentId);
  const scopes = !session.hasError && session.data?.authenticated ? session.data.scopes : undefined;
  if (
    (!projectsOpen && !open) ||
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
            <a
              href={mobileDownloadUrl}
              target="_blank"
              rel="noopener noreferrer"
              tabIndex={-1}
              aria-hidden="true"
            >
              <QRCodeSvg
                value={mobileDownloadUrl}
                size={116}
                level="M"
                marginSize={4}
                title={downloadLabel}
              />
            </a>
            <ol className="min-w-44 flex-1 list-decimal space-y-3 pl-4 text-sm text-muted-foreground">
              <li>
                <a
                  href={mobileDownloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-foreground underline underline-offset-2"
                >
                  {downloadLabel}
                </a>
                <div>
                  <T>Scan with your phone camera.</T>
                </div>
              </li>
              <li>
                <PhonePairing environmentId={environmentId} config={config} scopes={scopes} />
              </li>
              {config.mobilePush && scopes.includes(AuthOrchestrationReadScope) ? (
                <li>
                  <a
                    href={`${WEBSITE_URL}/docs/mobile-notifications`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-foreground underline underline-offset-2"
                  >
                    <T>Get alerts and live updates (optional)</T>
                  </a>
                  <div>
                    <T>
                      On your phone, open Settings → Notifications and turn on Device notifications.
                    </T>
                  </div>
                </li>
              ) : null}
            </ol>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </WelcomeSection>
  );
}

function PhonePairing({
  environmentId,
  config,
  scopes,
}: {
  readonly environmentId: EnvironmentId;
  readonly config: ServerConfig;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
}) {
  const enabled = isPublicRelayActive(config.settings, config.managedPolicy);
  const status = usePublicRelayStatus(enabled ? environmentId : null);
  const mode = pairingMode(enabled, status);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [invitation, setInvitation] = useState<DeviceInvitation | null>(null);
  const access = useEnvironmentQuery(
    invitation ? authEnvironment.accessChanges({ environmentId, input: null }) : null,
  );

  return (
    <>
      {mode === "direct" || status?.state === "superseded" || status?.state === "invalid-url" ? (
        <T>
          For direct pairing, add a device in{" "}
          <Link className="underline" to="/settings/access">
            Sharing &amp; access
          </Link>
          .
        </T>
      ) : (
        <>
          <T>Choose what your phone can access, then pair it in the app.</T>
          <div className="mt-2">
            <CreatePairingLinkDialog
              environmentId={environmentId}
              triggerRef={triggerRef}
              mode={mode}
              delegatableScopes={scopes}
              onCreated={setInvitation}
            />
          </div>
        </>
      )}
      {invitation ? (
        <PairingLinkCreatedDialog
          key={invitation.id}
          finalFocus={triggerRef}
          {...invitationDetails(invitation, access, ({ credential, relay }) =>
            resolvePairingShareValue(credential, relay?.relayEndpoint, {
              environmentId,
              relayUrl: relay?.relayUrl,
              irohRelayUrls: relay?.irohRelayUrls,
              routes: config.directEndpoints?.map((endpoint) => endpoint.httpBaseUrl),
            }),
          )}
          onClose={() => setInvitation(null)}
        />
      ) : null}
    </>
  );
}
