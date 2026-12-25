import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@supaterm/contracts/environment";
import { resolveEnvironmentMachineKind } from "@supaterm/contracts/server";

import type { EnvironmentPresentation } from "./connection/presentation.ts";

/** The SF Symbol of each kind of machine, which both mobile apps draw on Android too. */
export const MACHINE_SYMBOLS = {
  server: "server.rack",
  cloud: "cloud",
  linux: "terminal",
  desktop: "desktopcomputer",
  laptop: "laptopcomputer",
  "mac-mini": "macmini",
  "mac-studio": "macstudio",
} as const satisfies Record<EnvironmentMachineKind, string>;

/** The symbol of an environment, for a menu that lists several. */
export const environmentSymbol = (
  presentations: ReadonlyMap<EnvironmentId, Pick<EnvironmentPresentation, "serverConfig">>,
  environmentId: EnvironmentId,
) =>
  MACHINE_SYMBOLS[
    resolveEnvironmentMachineKind(presentations.get(environmentId)?.serverConfig ?? null)
  ];
