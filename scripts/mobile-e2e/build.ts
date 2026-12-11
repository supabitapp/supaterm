// @effect-diagnostics nodeBuiltinImport:off - Native builds run before device startup.
import * as NodeProcess from "node:process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { run } from "./process.ts";

export const BUNDLE_ID = "com.supaterm.mobile.dev";
export const BUILD_ENV = {
  ...NodeProcess.env,
  APP_VARIANT: "development",
  MOBILE_VERSION_POLICY: "appVersion",
  SUPATERM_IOS_PERSONAL_TEAM: "0",
  CI: "1",
  EXPO_NO_GIT_STATUS: "1",
};

export async function prepareClient(platform: "ios" | "android", output: string) {
  const abi =
    NodeProcess.env.SUPATERM_E2E_ANDROID_IMAGE?.split(";").at(-1) ??
    (NodeProcess.arch === "arm64" ? "arm64-v8a" : "x86_64");
  if (platform === "android" && abi !== "arm64-v8a" && abi !== "x86_64")
    throw new Error(`Unsupported Android ABI: ${abi}`);
  const { stdout } = await run(
    NodeProcess.execPath,
    [
      "scripts/mobile-native-client.ts",
      "ensure",
      platform,
      "--prepare",
      ...(platform === "android" ? ["--abi", abi] : []),
    ],
    {
      logPath: NodePath.join(output, "native-build.log"),
      timeoutMs: 2_700_000,
      processGroup: true,
    },
  );
  const fingerprint = (
    JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}") as {
      fingerprint?: string;
    }
  ).fingerprint;
  if (!fingerprint) throw new Error("The native client build did not report a fingerprint.");
  return NodePath.join(
    NodeOS.homedir(),
    ".cache/supaterm/native-clients/artifacts",
    platform,
    platform === "ios" ? "development" : `development-${abi}`,
    fingerprint,
    platform === "ios" ? "SupatermDev.app" : "app-debug.apk",
  );
}
