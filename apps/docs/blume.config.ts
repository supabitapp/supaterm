import { defineConfig } from "blume";

export default defineConfig({
  title: "Supaterm",
  content: { root: "../../docs/user" },
  deployment: { site: "https://supaterm.com", base: "/docs" },
  theme: {
    mode: "dark",
    toggle: false,
    fonts: { body: "dm-sans", display: "dm-sans", mono: "jetbrains-mono" },
  },
  feedback: false,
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
