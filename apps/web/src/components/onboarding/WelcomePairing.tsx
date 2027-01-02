import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { ChevronRightIcon } from "@supaterm/icons";
import { useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { connectPairing } from "../../connection/onboarding";
import { useConnectEnvironment } from "../../hooks/useConnectEnvironment";
import { isImeComposing } from "../../lib/imeComposition";
import { useAtomCommand } from "../../state/use-atom-command";
import { InstallSupatermCommands } from "../InstallSupatermCommands";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { PairingInvitationField, usePairingInvitation } from "../settings/PairingInvitationField";
import { WelcomeShell } from "./WelcomePage";
import { WelcomeSection } from "./WelcomeSection";

/** The Welcome page before there is a computer to set up, as in the relay companion. */
export function WelcomePairing({
  onPaired,
}: {
  readonly onPaired: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const router = useRouter();
  const desktopBridge = window.desktopBridge;
  const connectPairingEnvironment = useAtomCommand(connectPairing, { reportFailure: false });
  const { notifyConnected } = useConnectEnvironment();
  const invitation = usePairingInvitation(desktopBridge);
  const [isPairing, setIsPairing] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const submitDisabled = isPairing || invitation.empty;
  const submit = async () => {
    if (submitDisabled) return;
    setIsPairing(true);
    setErrorMessage("");
    const pairedFrom = router.state.location.href;
    const resolved = await invitation.resolve();
    if (resolved.error !== undefined) {
      setIsPairing(false);
      setErrorMessage(resolved.error);
      return;
    }
    const result = await connectPairingEnvironment({ pairingUrl: resolved.pairingUrl });
    setIsPairing(false);
    if (result._tag === "Success") {
      const { environmentId, fleet } = result.value;
      if (fleet !== undefined) notifyConnected(fleet);
      // Setup may be left mid-pairing, now that Settings opens during first run.
      if (router.state.location.href === pairedFrom) onPaired(environmentId);
      return;
    }
    if (isAtomCommandInterrupted(result)) return;
    const cause = squashAtomCommandFailure(result);
    setErrorMessage(cause instanceof Error ? cause.message : gt`Pairing failed.`);
  };

  return (
    <WelcomeShell subtitle={gt`Connect the computer you want to work on.`}>
      <div className="mt-10 border-t border-border/60">
        <WelcomeSection title={gt({ context: "section heading, the machine to pair" })`Computer`}>
          <form
            className="space-y-3 py-2"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <PairingInvitationField
              value={invitation.value}
              wordsSupported={Boolean(desktopBridge)}
              invalid={Boolean(errorMessage)}
              describedBy={errorMessage ? "onboarding-pairing-error" : undefined}
              disabled={isPairing}
              onChange={(value, message) => {
                setErrorMessage(message ?? "");
                invitation.setValue(value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && isImeComposing(event)) event.preventDefault();
              }}
            />
            {errorMessage ? (
              <Alert id="onboarding-pairing-error" variant="error">
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            ) : null}
            <Collapsible>
              <div className="flex items-center justify-between gap-3">
                <CollapsibleTrigger
                  type="button"
                  className="group flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
                >
                  <ChevronRightIcon className="size-3.5 group-data-panel-open:rotate-90" />
                  <T>Where do I get an invitation?</T>
                </CollapsibleTrigger>
                <Button type="submit" disabled={submitDisabled}>
                  {isPairing
                    ? gt`Pairing...`
                    : gt({ context: "verb, pairs with a computer" })`Pair`}
                </Button>
              </div>
              <CollapsiblePanel>
                <p className="pt-3 text-sm text-muted-foreground">
                  <T>On the other computer, open Settings → Sharing & access → Pair a device.</T>
                </p>
                <p className="mt-3 text-sm font-medium">{gt`Terminal`}</p>
                <InstallSupatermCommands command="supaterm pair --tailscale" className="mt-2" />
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  <T>
                    Start Supaterm or run <code className="font-mono">supaterm serve</code> there
                    first. <code className="font-mono">--tailscale</code> sets up an HTTPS address
                    through the Tailscale app on that computer. For other ways to pair, run{" "}
                    <code className="font-mono">supaterm pair --help</code>.
                  </T>
                </p>
              </CollapsiblePanel>
            </Collapsible>
          </form>
        </WelcomeSection>
      </div>
    </WelcomeShell>
  );
}
