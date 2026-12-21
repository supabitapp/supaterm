import { bindings, defineConfig } from "@cloudflare/config/public";
import { INSTALLER_HOST } from "./installer.ts";

export default defineConfig({
  accountId: "0590e876aba1d68fc6c82a657092da2d",
  worker: {
    name: "supaterm-cdn",
    compatibilityDate: "2026-10-01",
    entrypoint: "index.ts",
    workersDev: false,
    previewUrls: false,
    cache: {
      enabled: true,
    },
    domains: [INSTALLER_HOST],
    env: {
      INSTALLERS: bindings.r2({
        name: "supaterm-installers",
      }),
    },
  },
});
