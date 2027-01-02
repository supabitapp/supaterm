/** Where native code keeps each Keychain item it lists. A settled item names its new group first. */
export type CredentialRoutes = Record<
  string,
  { readonly groups: readonly string[]; readonly pending: boolean } | undefined
>;

// Native code never listed a newer key, so it has no older item to move and starts where the
// settled items are. A native build that lists the key later looks in that group first.
export const credentialRoute = (routes: CredentialRoutes | undefined, key: string) =>
  routes?.[key] ?? Object.values(routes ?? {}).find((route) => route?.pending === false);
