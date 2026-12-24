import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@supaterm/client-runtime/state/runtime";
import { AuthFilesystemReadScope } from "@supaterm/contracts/auth";
import type { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { useGT } from "gt-react";

import { resolveAssetUrl } from "~/assets/assetUrls";

import { assetEnvironment } from "~/state/assets";
import { serverEnvironment } from "~/state/server";
import { readPreparedConnection, useEnvironmentScope } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

/** Mints a URL that serves a host file's bytes; null when this connection cannot read files or its server cannot serve them. */
export function useFileUrl(environmentId: EnvironmentId | null) {
  const gt = useGT();
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const serverDownloads = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.draftFileDownloads === true,
  );
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  if (!canReadFiles || !serverDownloads || environmentId === null) return null;
  return async (cwd: string, path: string) => {
    const httpBaseUrl = readPreparedConnection(environmentId)?.httpBaseUrl;
    if (!httpBaseUrl) throw new Error(gt`Reconnect to the environment and try again.`);
    const result = await createUrl({
      environmentId,
      input: { resource: { _tag: "draft-workspace-file", cwd, path, disposition: "attachment" } },
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    const url = resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
    if (!url) throw new Error(gt`The file could not be loaded. Try again.`);
    return url;
  };
}
