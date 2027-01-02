import { connectionAddressLabel } from "@supaterm/client-runtime/connection";
import { Alert, AlertDescription } from "../ui/alert";
import type { AuthSessionState } from "@supaterm/contracts/auth";
import { squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import React, { startTransition, useEffect, useEffectEvent, useRef, useState } from "react";

import type { PairingFleetOutcome } from "@supaterm/client-runtime/connection";
import { fleetConsentText } from "@supaterm/client-runtime/state/fleet";
import { connectPairing } from "../../connection/onboarding";
import {
  peekPairingTokenFromUrl,
  stripPairingTokenFromUrl,
  submitServerAuthCredential,
} from "../../environments/primary";
import { rememberFleetPairing } from "../../fleetPairing";
import { readHostedPairingRequest } from "../../hostedPairing";
import { PairingFleetText } from "../PairingFleetText";
import { resolveRemotePairingTarget } from "@supaterm/shared/remote";
import { QrCode } from "@supaterm/shared/qrCode";
import { Button, InlineButton } from "../ui/button";
import { Input } from "../ui/input";
import { QRCodeSvg } from "../ui/qr-code";
import { StandalonePage, StandalonePageHeader } from "../ui/standalone-page";
import { useAtomCommand } from "../../state/use-atom-command";
import { msg, mSource, T, useGT, Var, useMessages, type M } from "gt-react";
import { type MessageResolver } from "~/i18n/messages";
import { errorDisplayMessage } from "@supaterm/client-runtime/errors";

export function PairingPendingSurface() {
  const gt = useGT();
  return (
    <StandalonePage>
      <StandalonePageHeader
        title={gt`Pairing with this environment`}
        description={gt`Validating the pairing link and preparing your session.`}
      />
    </StandalonePage>
  );
}

export function PairingRouteSurface({
  auth,
  initialErrorMessage,
  onAuthenticated,
}: {
  auth: AuthSessionState["auth"];
  initialErrorMessage?: string;
  onAuthenticated: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const [autoPairToken] = useState<string | null>(peekPairingTokenFromUrl);
  const [autoPairingUrl] = useState(() => window.location.href);
  const [credential, setCredential] = useState(autoPairToken ?? "");
  const [errorMessage, setErrorMessage] = useState(initialErrorMessage ?? "");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const autoSubmitAttemptedRef = useRef(false);

  const submitCredential = async (nextCredential: string, pairingUrl?: string) => {
    setIsSubmitting(true);
    setErrorMessage("");

    const submitError = await submitServerAuthCredential(nextCredential, pairingUrl).then(
      () => null,
      (error) => errorMessageFromUnknown(error, messages),
    );

    setIsSubmitting(false);

    if (submitError) {
      setErrorMessage(submitError);
      return;
    }
    if (pairingUrl !== undefined) rememberFleetPairing(pairingUrl);

    startTransition(() => {
      onAuthenticated();
    });
  };

  const handleSubmit = async (event?: React.SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();
    await submitCredential(credential);
  };

  const autoSubmit = useEffectEvent((token: string, pairingUrl: string) => {
    void submitCredential(token, pairingUrl);
  });

  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- strips the pairing token from the URL and submits it once when the route carries one
  useEffect(() => {
    if (!autoPairToken || autoSubmitAttemptedRef.current) {
      return;
    }

    autoSubmitAttemptedRef.current = true;
    stripPairingTokenFromUrl();
    autoSubmit(autoPairToken, autoPairingUrl);
  }, [autoPairToken, autoPairingUrl]);

  return (
    <StandalonePage>
      <StandalonePageHeader
        title={gt`Pair with this environment`}
        description={describeAuthGate(auth.bootstrapMethods, messages)}
      />

      <form className="mt-6 space-y-4" onSubmit={(event) => void handleSubmit(event)}>
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="pairing-token">
            <T>Pairing token</T>
          </label>
          <Input
            id="pairing-token"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            disabled={isSubmitting}
            nativeInput
            onChange={(event) => setCredential(event.currentTarget.value)}
            placeholder={gt`Paste a pairing token`}
            spellCheck={false}
            data-broadcast-field
            value={credential}
            aria-describedby="pairing-token-help"
          />
          <p id="pairing-token-help" className="text-xs text-muted-foreground">
            {describeSupportedMethods(auth.bootstrapMethods, messages)}
          </p>
        </div>

        {errorMessage ? (
          <Alert variant="error">
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <Button disabled={isSubmitting} size="sm" type="submit">
            {isSubmitting ? gt`Pairing…` : gt({ context: "verb, pairs with a computer" })`Pair`}
          </Button>
          <InlineButton
            tone="muted"
            touchTarget="padded"
            className="pointer-coarse:-me-1.5"
            disabled={isSubmitting}
            onClick={() => window.location.reload()}
          >
            <T>Reload app</T>
          </InlineButton>
        </div>
      </form>
    </StandalonePage>
  );
}

export function HostedPairingRouteSurface() {
  const gt = useGT();
  const m = useMessages();
  const connectPairingEnvironment = useAtomCommand(connectPairing, {
    reportFailure: false,
  });
  const [request] = useState(readHostedPairingRequest);
  const [joinsFleet] = useState(() => {
    if (!request) return false;
    try {
      const { fleet } = resolveRemotePairingTarget({ pairingUrl: request.pairingUrl });
      return fleet?.kind === "app";
    } catch {
      return false;
    }
  });
  // The origin shows the scheme along with the host.
  const [origin] = useState(() => {
    if (!request) return null;
    try {
      return connectionAddressLabel(
        new URL(
          resolveRemotePairingTarget({ host: request.host, pairingCode: request.token })
            .httpBaseUrl,
        ).origin,
      );
    } catch {
      return null;
    }
  });
  const [showsQrCode] = useState(() => {
    if (!request) return false;
    try {
      QrCode.encodeText(request.pairingUrl, QrCode.Ecc.MEDIUM);
      return true;
    } catch {
      return false;
    }
  });
  const [status, setStatus] = useState<"confirm" | "pairing" | "paired" | "error">(
    origin ? "confirm" : "error",
  );
  const [message, setMessage] = useState(
    origin
      ? m(msg("This link adds a backend to this browser. Continue only if you trust it."))
      : request
        ? m(msg("This pairing link has an invalid backend host."))
        : m(msg("This pairing link is missing its backend host or token.")),
  );
  const [canRetry, setCanRetry] = useState(false);
  const [fleet, setFleet] = useState<PairingFleetOutcome>();
  // Nothing is sent to the link's host until the user confirms.
  // The token stays in the URL until then: the root route picks this page from it.
  const tokenSubmittedRef = useRef(false);

  const submitHostedPairingRequest = async () => {
    if (!request) {
      setStatus("error");
      setMessage(gt`This pairing link is missing its backend host or token.`);
      setCanRetry(false);
      return;
    }

    if (tokenSubmittedRef.current) {
      setStatus("error");
      setMessage(
        gt`This one-time pairing token was already submitted. Request a new pairing link.`,
      );
      setCanRetry(false);
      return;
    }

    setStatus("pairing");
    setMessage(gt`Connecting to this backend.`);
    setCanRetry(false);
    tokenSubmittedRef.current = true;
    stripPairingTokenFromUrl();

    const result = await connectPairingEnvironment({
      pairingUrl: request.pairingUrl,
    });
    if (result._tag === "Success") {
      setStatus("paired");
      setFleet(result.value.fleet);
      setMessage(
        gt`${{ environment: request.label || "The environment" }} is saved in this browser.`,
      );
      return;
    }

    tokenSubmittedRef.current = false;
    setStatus("error");
    setCanRetry(true);
    setMessage(
      gt`${{ error: errorMessageFromUnknown(squashAtomCommandFailure(result), m) }} If the backend accepted this one-time token, request a new pairing link before retrying.`,
    );
  };

  return (
    <StandalonePage>
      <StandalonePageHeader
        title={
          status === "paired"
            ? gt`Backend paired`
            : status === "error"
              ? gt`Pairing failed`
              : status === "confirm"
                ? gt`Add this backend?`
                : gt`Pairing backend`
        }
        description={message}
      />

      {request ? (
        <div className="mt-5 rounded-lg border border-border/70 bg-background/55 px-3 py-3 text-xs leading-relaxed text-muted-foreground">
          <T>
            Host:{" "}
            <span className="font-mono text-foreground/80">
              <Var>{origin ?? request.host}</Var>
            </span>
          </T>
        </div>
      ) : null}

      {joinsFleet && status === "confirm" ? (
        <p className="mt-4 text-sm text-pretty">{fleetConsentText("app", m)}</p>
      ) : null}
      {fleet === undefined ? null : (
        <p className="mt-4 text-sm text-pretty text-muted-foreground" role="status">
          <PairingFleetText outcome={fleet} />
        </p>
      )}

      {request && status === "confirm" ? (
        <div className="mt-4 flex items-center gap-4">
          {showsQrCode ? (
            <div className="pointer-events-none hidden shrink-0 select-none rounded-lg bg-white p-2 sm:block">
              <QRCodeSvg
                value={request.pairingUrl}
                size={192}
                level="M"
                marginSize={2}
                title={gt`Pairing link QR code`}
              />
            </div>
          ) : null}
          <p className="text-sm text-pretty text-muted-foreground [&_strong]:whitespace-nowrap">
            <T>
              Pairing the Supaterm mobile app? Open <strong>Connect an environment</strong> in the
              app and scan the QR code or paste this link there instead.
            </T>
          </p>
        </div>
      ) : null}

      {status === "error" ? (
        <Alert variant="error" className="mt-5">
          <AlertDescription>
            <T>
              Verify the backend is reachable from this browser, supports CORS for hosted clients,
              and is served over HTTPS when opening this page from HTTPS.
            </T>
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="mt-6 flex flex-wrap gap-2">
        {status === "confirm" ? (
          <>
            <Button size="sm" onClick={() => void submitHostedPairingRequest()}>
              <T>Add backend</T>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                stripPairingTokenFromUrl();
                window.location.href = "/";
              }}
            >
              <T>Cancel</T>
            </Button>
          </>
        ) : status === "pairing" ? (
          <Button disabled size="sm">
            <T>Pairing…</T>
          </Button>
        ) : canRetry ? (
          <Button size="sm" onClick={() => void submitHostedPairingRequest()}>
            <T>Try again</T>
          </Button>
        ) : null}
        {status === "paired" ? (
          <Button size="sm" variant="outline" onClick={() => (window.location.href = "/")}>
            <T>Open app</T>
          </Button>
        ) : null}
      </div>
    </StandalonePage>
  );
}

function errorMessageFromUnknown(error: unknown, m: M): string {
  const detail = errorDisplayMessage(error, m);
  if (detail !== null) return detail;

  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }

  return m(msg("Authentication failed."));
}

function describeAuthGate(
  bootstrapMethods: ReadonlyArray<string>,
  resolve: MessageResolver = mSource,
): string {
  if (bootstrapMethods.includes("desktop-bootstrap")) {
    return resolve(
      msg("This environment expects a trusted pairing credential before the app can connect."),
    );
  }

  return resolve(msg("Enter a pairing token to start a session with this environment."));
}

function describeSupportedMethods(
  bootstrapMethods: ReadonlyArray<string>,
  resolve: MessageResolver = mSource,
): string {
  if (
    bootstrapMethods.includes("desktop-bootstrap") &&
    bootstrapMethods.includes("one-time-token")
  ) {
    return resolve(
      msg(
        "Desktop-managed pairing and one-time pairing tokens are both accepted for this environment.",
      ),
    );
  }

  if (bootstrapMethods.includes("desktop-bootstrap")) {
    return resolve(
      msg(
        "This environment is desktop-managed. Open it from the desktop app or paste a bootstrap credential if one was issued explicitly.",
      ),
    );
  }

  return resolve(
    msg(
      "This environment accepts one-time pairing tokens. Pairing links can open this page directly, or you can paste the token here.",
    ),
  );
}
