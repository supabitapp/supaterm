export const LISTENER_OWNER_ENV = "SUPATERM_LISTENER_OWNER";

export const listenerOwner = (providerSessionId: string, loadId?: string): string =>
  `${encodeURIComponent(providerSessionId)}${loadId === undefined ? "" : `/${loadId}`}`;
