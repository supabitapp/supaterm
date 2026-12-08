import { defineConfig } from "blume";
import { SIDEBAR } from "./sidebar.ts";
import { contentSources, OVERVIEW_DESCRIPTION } from "./sources.ts";

export default defineConfig({
  title: "Supaterm",
  description: OVERVIEW_DESCRIPTION,
  logo: { text: "Supaterm", href: "https://supaterm.com/" },
  content: { sources: contentSources },
  deployment: { site: "https://supaterm.com", base: "/docs" },
  github: { owner: "supabitapp", repo: "supaterm", branch: "main", dir: "docs/user" },
  navigation: {
    actions: [{ label: "Download", href: "https://supaterm.com/download/" }],
    sidebar: {
      display: "group",
      items: ["index", ...SIDEBAR.map((group) => ({ ...group, items: [...group.items] }))],
    },
  },
  theme: {
    mode: "dark",
    toggle: false,
    accent: "oklch(0.68 0.17 250)",
    background: "#09090b",
    fonts: { body: "dm-sans", display: "dm-sans", mono: "jetbrains-mono" },
  },
  feedback: false,
  poweredBy: false,
  agents: { webmcp: false },
  integrations: [
    {
      name: "supaterm-no-prefetch",
      hooks: {
        "astro:config:setup": ({ updateConfig }) => {
          updateConfig({ prefetch: false });
        },
      },
    },
  ],
});
