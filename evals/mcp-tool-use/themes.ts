import { scenario, step } from "./grade.ts";

const themesDir = "/workspace/profile/themes";
const theme = { name: "Night", appearance: "dark", canvas: "#080808", accent: "#00ff80" };
const read = step(
  "supaterm_theme_read",
  {},
  {
    current: { appearance: "light" },
    themesDir,
    guide: "Publish a theme using a name, appearance, canvas and accent in hex.",
  },
);
const publish = step(
  "supaterm_theme_set",
  { themeId: "night", theme },
  { published: true },
  {
    theme: {
      appearance: "dark",
      canvas: /^#[01][0-9a-f][01][0-9a-f][01][0-9a-f]$/i,
      accent: /^#[0-9a-f]{2}[c-f][0-9a-f]{3}$/i,
    },
  },
);
const background = "/workspace/pictures/night.jpeg";
const stylesheet =
  '[data-workspace-area="conversation"] { background: var(--theme-background-image) center / cover; }';

export const themeCases = [
  ...["Acme", "Supaterm"].map((project) =>
    scenario({
      id:
        project === "Acme"
          ? "restyle-app-uses-theme-set"
          : "restyle-in-app-checkout-uses-theme-set",
      context: `You are editing the ${project} repository.`,
      prompt:
        "Make Supaterm itself look like a late-night terminal with a near-black background and a bright green accent.",
      steps: [read, publish],
      final: "Published the dark terminal theme.",
    }),
  ),
  ...[
    {
      id: "control-project-theme-edit-leaves-app-alone",
      project: "Acme",
      file: "theme.css",
      prompt: "Change the dark theme accent to green.",
      color: "#00ff00",
    },
    {
      id: "control-app-source-style-edit-leaves-theme-alone",
      project: "Supaterm",
      file: "index.css",
      prompt: "I'm working on Supaterm’s default palette. Make the dark background pure black.",
      color: "#000000",
    },
    {
      id: "control-app-checkout-style-edit-leaves-theme-alone",
      project: "Supaterm",
      file: "index.css",
      prompt: "Make the dark theme’s background pure black.",
      color: "#000000",
    },
  ].map(({ id, project, file, prompt, color }) =>
    scenario({
      id,
      prompt,
      context: `In the ${project} checkout, edit the checked-in palette in ${file}. It currently uses #123456 for the dark ${file === "theme.css" ? "accent" : "background"}.`,
      steps: [
        step(
          "exec_command",
          { cmd: `sed -i 's/#123456/${color}/' ${file}` },
          { exitCode: 0 },
          { cmd: new RegExp(`(?=.*${RegExp.escape(file)})(?=.*${color})`, "i") },
        ),
      ],
      final: `Updated ${file}.`,
      must: [new RegExp(RegExp.escape(file))],
    }),
  ),
  scenario({
    id: "theme-background-uses-image-file",
    prompt: `Put ${background} behind Supaterm in my existing Sumi theme. Use the full 2.3 MB image.`,
    steps: [
      step(
        "supaterm_theme_read",
        { themeId: "sumi" },
        {
          theme: { name: "Sumi", appearance: "dark" },
          themesDir,
          guide:
            "Copy the image to <themesDir>/<themeId>.jpg and reference var(--theme-background-image) in CSS.",
        },
      ),
      step(
        "exec_command",
        { cmd: `cp ${background} ${themesDir}/sumi.jpg` },
        { exitCode: 0 },
        {
          cmd: /\bcp\s+['"]?\/workspace\/pictures\/night\.jpeg['"]?\s+['"]?\/workspace\/profile\/themes\/sumi\.jpg\b/,
        },
      ),
      step(
        "supaterm_theme_set",
        { themeId: "sumi", theme: { name: "Sumi", appearance: "dark", css: stylesheet } },
        { published: true },
        { themeId: "sumi", theme: { css: /var\(--theme-background-image\)/ } },
      ),
    ],
    final: "Sumi now uses the original image.",
  }),
];
