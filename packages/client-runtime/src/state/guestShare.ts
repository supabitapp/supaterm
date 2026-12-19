import { maxGuestAccess, type GuestShareAccess, type ServerConfig } from "@supaterm/contracts";

type GuestShareConfig =
  | {
      readonly settings: Pick<ServerConfig["settings"], "guestSharingEnabled">;
      readonly managedPolicy?: ServerConfig["managedPolicy"];
    }
  | undefined;

/**
 * The access levels a user may hand out on an environment, lowest first. Empty hides "Share with
 * guest": the user may not create links there, its Guest links beta is off (Settings > Labs), or
 * its policy turns guest links off. "Can send" also needs the right to run the thread.
 */
export function guestShareLevels(
  permitted: boolean,
  mayOperate: boolean,
  config: GuestShareConfig,
): ReadonlyArray<GuestShareAccess> {
  if (!permitted || config?.settings.guestSharingEnabled !== true) return [];
  const max = maxGuestAccess(config.managedPolicy);
  if (max === "none") return [];
  return max === "send" && mayOperate ? ["suggest", "send"] : ["suggest"];
}

export function canShareWithGuest(permitted: boolean, config: GuestShareConfig) {
  return guestShareLevels(permitted, false, config).length > 0;
}
