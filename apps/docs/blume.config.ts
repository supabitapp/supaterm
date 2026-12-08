import { defineConfig } from "blume";
import { SIDEBAR } from "./sidebar.ts";
import { contentSources, OVERVIEW_DESCRIPTION } from "./sources.ts";

export default defineConfig({
  title: "Supaterm",
  description: OVERVIEW_DESCRIPTION,
  logo: { text: "Supaterm", href: "https://supaterm.com/" },
  content: { sources: contentSources },
  deployment: { site: "https://supaterm.com", base: "/docs" },
  github: { owner: "supabitapp", repo: "supaterm", branch: "main", dir: "apps/docs" },
  navigation: {
    tabs: [
      { label: "Docs", path: "/" },
      { label: "Download", path: "/download", href: "https://supaterm.com/download" },
      { label: "Studio", path: "/studio", href: "https://supaterm.com/studio" },
      {
        label: "Changelog",
        path: "/changelog",
        href: "https://github.com/supabitapp/supaterm/releases",
      },
      { label: "GitHub", path: "/github", href: "https://github.com/supabitapp/supaterm" },
    ],
    sidebar: {
      display: "group",
      items: ["index", ...SIDEBAR],
    },
  },
  theme: {
    accent: { light: "oklch(0.55 0.17 250)", dark: "oklch(0.68 0.17 250)" },
    background: { dark: "#09090b" },
    fonts: { body: "dm-sans", display: "dm-sans", mono: "jetbrains-mono" },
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
