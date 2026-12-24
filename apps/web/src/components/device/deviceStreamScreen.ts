import type { DeviceScreenSize } from "@supaterm/client-runtime/device/stream";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

export const deviceScreenKey = (environmentId: EnvironmentId, hostId: string, deviceId: string) =>
  `${environmentId}\u0000${hostId}\u0000${deviceId}`;

/**
 * A mounted mini player retains its last reported size while its stream reconnects.
 */
export const deviceStreamScreenAtom = Atom.family((viewId: string) =>
  Atom.make<DeviceScreenSize | null>(null).pipe(Atom.withLabel(`device-stream-screen:${viewId}`)),
);
