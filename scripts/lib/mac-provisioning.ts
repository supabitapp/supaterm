import Plist from "plist";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const browserEntitlement = "com.apple.developer.web-browser.public-key-credential";
const appGroupsEntitlement = "com.apple.security.application-groups";
const associatedDomainsEntitlement = "com.apple.developer.associated-domains";
const universalLinkDomain = "applinks:app.supaterm.com";
const sharedKeyGroup = "group.com.supaterm.desktop.credentials";
const retiringTeamId = "9ZLSJ2GN2B";
const decodeProfile = Schema.decodeUnknownEffect(
  Schema.Struct({
    TeamIdentifier: Schema.Array(Schema.String),
    Entitlements: Schema.Struct({
      [browserEntitlement]: Schema.optional(Schema.Boolean),
      [appGroupsEntitlement]: Schema.optional(Schema.Array(Schema.String)),
      // A profile grants every domain as the string `*`, or lists the ones it allows.
      [associatedDomainsEntitlement]: Schema.optional(
        Schema.Union([Schema.String, Schema.Array(Schema.String)]),
      ),
      "keychain-access-groups": Schema.optional(Schema.Array(Schema.String)),
    }),
  }),
);
const decodeEntitlements = Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.Boolean));

class PropertyListParseError extends Schema.TaggedError<PropertyListParseError>()(
  "PropertyListParseError",
  { source: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not parse the ${this.source} property list.`;
  }
}

export const prepareMacProvisioning = Effect.fn("prepareMacProvisioning")(function* (input: {
  readonly platform: string;
  readonly signed: boolean;
  readonly repoRoot: string;
  readonly stageAppDir: string;
  readonly appId: string;
}) {
  if (input.platform !== "mac" || !input.signed) return;
  const provisioningProfile = yield* Config.String("SUPATERM_MACOS_PROVISIONING_PROFILE").pipe(
    Config.option,
  );
  if (Option.isNone(provisioningProfile) || provisioningProfile.value.trim().length === 0) return;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const profilePath = path.resolve(input.repoRoot, provisioningProfile.value);
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const xml = yield* spawner.string(
    ChildProcess.make("security", ["cms", "-D", "-i", profilePath]),
  );
  const parsedProfile = yield* Effect.try({
    try: () => Plist.parse(xml),
    catch: (cause) => new PropertyListParseError({ source: "provisioning profile", cause }),
  });
  const profile = yield* decodeProfile(parsedProfile);
  const teamId = profile.TeamIdentifier[0];
  if (teamId && /^[A-Z0-9]{10}$/.test(teamId)) {
    const keychainGroup = `${teamId}.${input.appId}.webauthn`;
    // Touch ID passkeys stay behind in the group of the team that saved them.
    const authorized =
      teamId !== retiringTeamId &&
      (profile.Entitlements["keychain-access-groups"] ?? []).some((group) =>
        group.endsWith("*")
          ? keychainGroup.startsWith(group.slice(0, -1))
          : group === keychainGroup,
      );
    // A pull request's bundle must never reach the key for saved connections.
    const untrusted = yield* Config.Boolean("SUPATERM_DESKTOP_UNTRUSTED_BUNDLE").pipe(
      Config.withDefault(false),
    );
    const sharedKey =
      !untrusted && (profile.Entitlements[appGroupsEntitlement] ?? []).includes(sharedKeyGroup);
    const browserPasskeys = profile.Entitlements[browserEntitlement] === true;
    const universalLinks = profile.Entitlements[associatedDomainsEntitlement] !== undefined;
    if (authorized || browserPasskeys || sharedKey || universalLinks) {
      const entitlementsPath = path.join(input.stageAppDir, "entitlements.mac.plist");
      const appEntitlements = yield* fs
        .readFileString(path.join(input.repoRoot, "apps/desktop/resources/entitlements.mac.plist"))
        .pipe(
          Effect.flatMap((xml) =>
            Effect.try({
              try: () => Plist.parse(xml),
              catch: (cause) => new PropertyListParseError({ source: "app entitlements", cause }),
            }),
          ),
          Effect.flatMap(decodeEntitlements),
        );
      yield* fs.writeFileString(
        entitlementsPath,
        Plist.build({
          ...appEntitlements,
          "com.apple.application-identifier": `${teamId}.${input.appId}`,
          "com.apple.developer.team-identifier": teamId,
          ...(authorized ? { "keychain-access-groups": [keychainGroup] } : {}),
          ...(browserPasskeys ? { [browserEntitlement]: true } : {}),
          ...(sharedKey ? { [appGroupsEntitlement]: [sharedKeyGroup] } : {}),
          ...(universalLinks ? { [associatedDomainsEntitlement]: [universalLinkDomain] } : {}),
        }),
      );
      yield* Effect.log(
        `[desktop-artifact] Touch ID: ${authorized}, browser passkeys: ${browserPasskeys}, shared key: ${sharedKey}, universal links: ${universalLinks}.`,
      );
      return {
        entitlementsPath,
        provisioningProfilePath: profilePath,
        webAuthn: {
          ...(authorized ? { touchIdKeychainAccessGroup: keychainGroup } : {}),
          browserPasskeys,
        },
        ...(sharedKey
          ? {
              sharedKey: {
                accessGroup: sharedKeyGroup,
                keepElectronCopy: teamId === retiringTeamId,
              },
            }
          : {}),
      };
    }
  }
  yield* Effect.log(
    "[desktop-artifact] The provisioning profile grants no entitlements the app uses.",
  );
});
