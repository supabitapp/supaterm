import type { ProviderAuthResponse } from "@supaterm/contracts/providerSetup";
import { useEffect, useRef, useState } from "react";
import { GhosttyTerminalSurface } from "@supaterm/terminal-ghostty/surface";
import { webGhosttyHost } from "../../terminal/ghostty/host";
import { ensureLocalApi } from "../../localApi";
import { useStableCallback } from "../../hooks/useStableCallback";
import { trackTerminalTheme } from "../../terminal/ghostty/theme";
import { useGT } from "gt-react";

export default function ProviderAuthTerminal({
  output,
  outputOffset,
  onResponse,
}: {
  readonly output: string;
  readonly outputOffset?: number | undefined;
  readonly onResponse: (response: Extract<ProviderAuthResponse, { type: "terminal" }>) => void;
}) {
  const gt = useGT();
  const [surface, setSurface] = useState<GhosttyTerminalSurface | null>(null);
  const written = useRef(0);
  const [error, setError] = useState<string | null>(null);
  // The surface captures its callbacks once at creation.
  const respond = useStableCallback(onResponse);
  const offset = outputOffset ?? output.length;
  // oxlint-disable-next-line supaterm/no-unreasoned-state-sync -- writes new auth output into the imperative Ghostty terminal surface
  useEffect(() => {
    if (!surface) return;
    const delta = offset - written.current;
    if (delta > 0 && delta <= output.length) surface.write(output.slice(-delta));
    else if (delta !== 0) surface.resetAndWrite(output);
    written.current = offset;
  }, [surface, output, offset]);
  const mountSurface = (element: HTMLDivElement) => {
    let disposed = false;
    let created: GhosttyTerminalSurface | null = null;
    let stopObserving: (() => void) | undefined;
    const trackedTheme = trackTerminalTheme(element);
    void GhosttyTerminalSurface.create(element, {
      host: webGhosttyHost,
      theme: trackedTheme.theme,
      font: { size: 13 },
      onData: (data) => respond({ type: "terminal", data }),
      onBinary: (data) => respond({ type: "terminal", data, binary: true }),
      onReply: (data) => respond({ type: "terminal", data }),
      onResize: (cols, rows) => respond({ type: "terminal", data: "", size: { cols, rows } }),
      onSelectionChange: () => {},
      beforeKey: (event) => event.key !== "Tab",
      onLinkActivate: (url) => {
        if (/^https?:\/\//i.test(url))
          void ensureLocalApi()
            .shell.openExternal(url)
            .catch(() => setError(gt`Could not open the provider link.`));
      },
    })
      .then((terminal) => {
        if (disposed) {
          terminal.dispose();
          return;
        }
        created = terminal;
        stopObserving = trackedTheme.observe(terminal);
        written.current = 0;
        setSurface(terminal);
      })
      .catch(() => setError(gt`Could not load the sign-in terminal. Cancel and retry sign-in.`));
    return () => {
      disposed = true;
      stopObserving?.();
      created?.dispose();
      setSurface(null);
    };
  };
  return (
    <>
      <div
        ref={mountSurface}
        aria-label={gt`Provider sign-in terminal`}
        className="relative h-64 overflow-hidden rounded-md border border-border has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring"
      />
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive wrap-anywhere">
          {error}
        </p>
      ) : null}
    </>
  );
}
