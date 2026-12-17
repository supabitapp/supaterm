import { defineConfig } from "blume";
import {
  SUPATERM_DARK_THEME_COLORS as dark,
  SUPATERM_LIGHT_THEME_COLORS as light,
} from "../../packages/shared/src/themePalettes.ts";
import { SIDEBAR } from "./sidebar.ts";
import { contentSources, OVERVIEW_DESCRIPTION } from "./sources.ts";

const ALLO = {
  name: "Allo",
  variants: [{ src: "../marketing/src/assets/fonts/allo-latin.woff2" }],
};

const REPO = { owner: "supabitapp", repo: "supaterm" };
const REPO_URL = `https://github.com/${REPO.owner}/${REPO.repo}`;

export default defineConfig({
  title: "Supaterm",
  description: OVERVIEW_DESCRIPTION,
  logo: { image: "/logo.svg", text: "Supaterm", href: "https://supaterm.com/" },
  content: { sources: contentSources },
  deployment: { site: "https://supaterm.com", base: "/docs" },
  github: { ...REPO, branch: "main", dir: "apps/docs" },
  navigation: {
    tabs: [
      { label: "Docs", path: "/" },
      { label: "Download", path: "/download", href: "https://supaterm.com/download" },
      { label: "Changelog", path: "/changelog", href: `${REPO_URL}/releases` },
      { label: "GitHub", path: "/github", href: REPO_URL },
      { label: "llms.txt", path: "/llms.txt" },
    ],
    sidebar: {
      display: "group",
      items: ["index", ...SIDEBAR],
    },
  },
  theme: {
    accent: { light: light.updateForeground, dark: dark.updateForeground },
    background: { light: light.canvas, dark: dark.canvas },
    fonts: { body: ALLO, display: ALLO, mono: "jetbrains-mono" },
  },
  feedback: false,
  poweredBy: false,
  agents: { webmcp: false },
  integrations: [
    {
      name: "supaterm-astro-overrides",
      hooks: {
        // `x.html` pages let the marketing Worker's auto-trailing-slash handling serve Blume's
        // slashless URLs directly.
        "astro:config:setup": ({ updateConfig }) => {
          updateConfig({ prefetch: false, build: { format: "file" } });
        },
      },
    },
  ],
});
