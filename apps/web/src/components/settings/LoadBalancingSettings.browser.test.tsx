import { BearerConnectionTarget } from "@supaterm/client-runtime/connection";
import { EnvironmentId } from "@supaterm/contracts/baseSchemas";
import { DEFAULT_CLIENT_SETTINGS } from "@supaterm/contracts/settings";
import * as Option from "effect/Option";
import { expect, it } from "vite-plus/test";

import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "~/hooks/useSettings";
import { I18nProvider } from "~/i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "~/i18n/runtime";
import type { EnvironmentPresentation } from "~/state/environments";
import { render } from "../../../test/render";
import { LoadBalancingSettings } from "./LoadBalancingSettings";

function environment(id: string, label: string): EnvironmentPresentation {
  const environmentId = EnvironmentId.make(id);
  return {
    environmentId,
    label,
    displayUrl: null,
    pinned: false,
    entry: {
      target: new BearerConnectionTarget({ environmentId, label, connectionId: id }),
      profile: Option.none(),
      enabled: true,
    },
    connection: { phase: "connected", error: null, traceId: null },
    serverConfig: null,
    refusedRouteIds: [],
  };
}

it("summarizes each machine's preference in the UI language", async () => {
  using _settings = { [Symbol.dispose]: __resetClientSettingsPersistenceForTests };
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "de",
    loadBalancingEnabled: true,
    loadBalancingWeights: { laptop: 100, remote: 25, spare: 0 },
  });
  startI18n();
  await whenLocaleReady();
  const environments = [
    environment("laptop", "Laptop"),
    environment("remote", "Remote"),
    environment("spare", "Spare"),
  ];

  await using screen = await render(
    <I18nProvider>
      <LoadBalancingSettings environments={environments} />
    </I18nProvider>,
    { locale: false },
  );

  await expect
    .element(screen.getByText("Laptop bevorzugen · Remote seltener · Spare nur manuell"))
    .toBeVisible();
});
