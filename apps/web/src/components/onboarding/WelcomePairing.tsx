import type { EnvironmentId } from "@supaterm/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@supaterm/client-runtime/state/runtime";
import { ChevronRightIcon } from "@supaterm/icons";
import { useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { connectPairing } from "../../connection/onboarding";
import { joinPairingWords, pairingWordsIn } from "../../connection/pairingWords";
import { PAIRING_WORDS_FAILURE_MESSAGES } from "@supaterm/client-runtime/pairingWords";
import { m } from "../../i18n/messages";
import { isImeComposing } from "../../lib/imeComposition";
import { useAtomCommand } from "../../state/use-atom-command";
import { InstallSupatermCommands } from "../InstallSupatermCommands";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Input } from "../ui/input";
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
  const [pairingUrl, setPairingUrl] = useState("");
  const [isPairing, setIsPairing] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const submit = async () => {
    if (isPairing || pairingUrl.trim().length === 0) return;
    setIsPairing(true);
    setErrorMessage("");
    const pairedFrom = router.state.location.href;
    let link = pairingUrl.trim();
    const words = pairingWordsIn(link, desktopBridge);
    if (words !== null && desktopBridge) {
      const joined = await joinPairingWords(desktopBridge, words);
      if (joined._tag === "Failed") {
        setIsPairing(false);
        setErrorMessage(m(PAIRING_WORDS_FAILURE_MESSAGES[joined.reason]));
        return;
      }
      link = joined.pairingUrl;
    }
    const result = await connectPairingEnvironment({ pairingUrl: link });
    setIsPairing(false);
    if (result._tag === "Success") {
      // Setup may be left mid-pairing, now that Settings opens during first run.
      if (router.state.location.href === pairedFrom) onPaired(result.value);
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
            <div>
              <label
                className="block text-sm text-muted-foreground"
                htmlFor="onboarding-pairing-url"
              >
                {desktopBridge ? <T>Pairing link or pairing words</T> : <T>Pairing link</T>}
              </label>
              <Input
                id="onboarding-pairing-url"
                autoFocus
                aria-invalid={errorMessage.length > 0}
                aria-describedby={errorMessage ? "onboarding-pairing-error" : undefined}
                className="mt-2"
                size="lg"
                autoCapitalize="none"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                nativeInput
                readOnly={isPairing}
                placeholder="https://your-server:5230/pair#token=…"
                value={pairingUrl}
                onChange={(event) => setPairingUrl(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && isImeComposing(event)) {
                    event.preventDefault();
                  }
                }}
              />
            </div>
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
                  {desktopBridge ? (
                    <T>Need a pairing link or pairing words?</T>
                  ) : (
                    <T>Need a pairing link?</T>
                  )}
                </CollapsibleTrigger>
                <Button type="submit" disabled={isPairing || pairingUrl.trim().length === 0}>
                  {isPairing
                    ? gt`Pairing...`
                    : gt({ context: "verb, pairs with a computer" })`Pair`}
                </Button>
              </div>
              <CollapsiblePanel>
                <p className="pt-3 text-sm text-muted-foreground">
                  <T>On the computer with your code:</T>
                </p>
                <InstallSupatermCommands command="supaterm pair --tailscale" className="mt-2" />
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  <T>
                    Start Supaterm or run <code className="font-mono">supaterm serve</code> there
                    first. <code className="font-mono">--tailscale</code> sets up an HTTPS address
                    through the Tailscale app on that computer. For other ways to pair, run{" "}
                    <code className="font-mono">supaterm pair --help</code>.
                  </T>
                </p>
                {desktopBridge ? (
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                    <T>
                      For four pairing words to type here instead, open Settings → Sharing & access
                      there, choose Add device, then Get pairing words. This needs Encrypted Relay
                      turned on there.
                    </T>
                  </p>
                ) : null}
              </CollapsiblePanel>
            </Collapsible>
          </form>
        </WelcomeSection>
      </div>
    </WelcomeShell>
  );
}
