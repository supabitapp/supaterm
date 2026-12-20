export const upDescription = [
  "Choose how other devices connect and set up the background service.",
  "",
  "  supaterm up                    Choose access interactively",
  "  supaterm up --relay --no-lan   Use Encrypted Relay only",
  "  supaterm up --lan              Enable LAN and keep the relay setting",
  "  supaterm status --json         Read settings from a script",
  "",
  "  A restart stops running turns. Use --yes to allow it without a prompt.",
  "  https://supaterm.com/docs/remote-access",
].join("\n");

export const statusDescription = [
  "Show the configured service and access settings without testing connectivity.",
  "",
  "  supaterm status --json     Read settings from a script",
  "  supaterm service status    Check service health and logs",
  "",
  "  https://supaterm.com/docs/remote-access",
].join("\n");
