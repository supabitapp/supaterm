import { requireOptionalNativeModule } from "expo";

import { makeLiveFetch } from "./makeLiveFetch";

const native = requireOptionalNativeModule<{
  dropIdleFetchConnections?(): void;
  shareFetchLimitAcrossHosts?(): void;
}>("SupatermNativeControls");
native?.shareFetchLimitAcrossHosts?.();

const answeredAt = new Map<string, number>();

export const liveFetch: typeof fetch = async (input, init) => {
  if (!native?.dropIdleFetchConnections) return fetch(input, init);
  const { origin } = new URL(input instanceof Request ? input.url : input);
  if (Date.now() - (answeredAt.get(origin) ?? 0) > IDLE_LIMIT_MS) {
    native.dropIdleFetchConnections();
  }
  try {
    const response = await fetch(input, init);
    answeredAt.set(origin, Date.now());
    return response;
  } catch (error) {
    answeredAt.delete(origin);
    throw error;
  }
};
