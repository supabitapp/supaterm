# Appearance and themes

Customize Supaterm's theme, light/dark appearance, math rendering, and custom CSS. Appearance settings are saved per device or browser.

## Switch themes and appearance

- **Web and desktop**: Open **Settings → Appearance** to choose a theme and light, dark, or system mode. Pick different palettes for each mode with **Light theme** and **Dark theme**.
  - Open the theme picker from anywhere: `Cmd+Option+A` (macOS) or `Ctrl+Alt+A` (Windows/Linux), or **Change theme** in the command palette.
  - Cycle System / Light / Dark: `Cmd+Option+Shift+A` (macOS) or `Ctrl+Alt+Shift+A` (Windows/Linux), or **Change appearance** in the command palette. Remap both in [Keybindings](./keybindings.md).
- **Mobile**: Open **Settings → Appearance**. Mobile uses its own themes and text, code, and terminal preferences and does not follow environment themes. Under **Text**, choose **MesloLGS NF** as the **Monospace font** for terminal prompts that use Nerd Font symbols.
  - On Android 12+, the **Material You** theme pulls colors from your wallpaper, and can be chosen separately for light and dark. **Navigation** switches between One UI floating navigation and the standard Material navigation bar.

## Math

Turn on **Settings → Appearance → Render math** (per device) to render LaTeX in agent replies and Markdown previews on web, desktop, and mobile.

- Supports `$…$`, `$$…$$`, `\(…\)`, `\[…\]`, and fenced `math` blocks outside of code.
- Currency like `$5 and $10` stays plain text; use `\$` to escape other literal dollar signs.
- Copying a formula or exporting a table preserves the raw TeX. The composer and sent prompts do not typeset math.

## Motion

Panel motion follows your operating system's **Reduce Motion** preference. Turn it on to make panels open and close immediately.

## Custom themes

On web and desktop, choose **Create theme** in **Settings → Appearance** to edit a palette, import a Supaterm or VS Code theme, or export your theme as JSON. The editor's color picker can select an area of the app to find the color to change. An imported VS Code theme also colors code with its syntax colors.

### Terminal colors

Switching themes updates the 16 standard and bright ANSI colors in open terminals. Programs that specify their own RGB colors or use palette entries 16–255 keep those colors.

In the theme editor, turn on **Advanced** and search for **ANSI**. Choose a swatch to preview a color, or choose **Reset to automatic** in the picker to let the theme generate it. Older imports get automatic colors. To restore colors from the original file, import it again.

In a theme file, add `terminal` alongside `colors`. Set only the colors you want to override, using six-digit hex values. Each appearance has its own palette. The eight names are `black`, `red`, `green`, `yellow`, `blue`, `magenta`, `cyan` and `white`. Use `brightRed`, for example, for the bright variant.

```json
{
  "version": 1,
  "name": "After hours",
  "appearance": "dark",
  "colors": { "terminalBackground": "#17191f" },
  "terminal": { "dark": { "ansi": { "red": "#de6e7c", "brightRed": "#e8838f" } } }
}
```

On mobile, choose **Add theme** in **Settings → Appearance** to create a theme, or to add a Supaterm or VS Code theme from a file or copied JSON. It stays on that device. Custom CSS and syntax colors do not apply on mobile.

### Custom CSS

Open **Custom CSS** in the theme editor for styling beyond palette colors. Custom CSS is saved with the theme and included in exports.

- Use `.dark` or `:root:not(.dark)` to target one appearance.
- Target `data-slot` and other `data-` attributes (such as `[data-chat-header]` or `[data-slot="button"]`) rather than class names, which change between releases.
- External resource loading (`@import`, `image-set()`, and `url()` other than `data:` or `#id`) is blocked, so an imported theme can't send your screen to another site. Use a [background image](#background-image) for full-size images.
- **Recovery**: If custom CSS hides something you need, run `supaterm theme set midnight` on the server or press `Cmd+Option+A` / `Ctrl+Alt+A` to switch themes.

### Ask an agent

An agent running on the same machine as the server in **Full access** can restyle Supaterm for you (for example, "give Supaterm a solarized theme"). It publishes an [environment theme](#environment-themes) and switches connected web and desktop clients to it. Ask the agent to switch back to a built-in theme to undo. It can also arrange thread rows in the sidebar and the mobile thread list (for example, "put the branch on the top line and hide the project name"). Each device applies the layout once; your own later edits in **Settings → Appearance → Sidebar thread rows** (mobile: **Settings → Thread rows**) win.

## Environment themes

Environment themes come from the server serving your web app or the desktop app's local environment (or the local [background service](./background-service.md) when the built-in local environment is off). Remote browsers and other connections do not apply them.

Select a published theme in **Settings → Appearance** to track server updates, or **Duplicate** it for an independent editable copy. If the server stops publishing the selected theme, Supaterm falls back to its standard theme.

Manage the server default from the CLI:

```bash
supaterm theme set nightfall   # Set the default and switch connected and reconnecting clients once
supaterm theme clear           # Remove the default without changing current client themes
supaterm theme show            # List the default and all published themes
```

### Publish a theme

Save an exported theme JSON into `~/.supaterm/userdata/themes/` on the server (or `themes/` under your custom state directory). The filename sets the theme ID (`nightfall.json` → `supaterm theme set nightfall`). Avoid reserved IDs (`system`, `light`, `dark`, or built-in theme IDs).

You can also use a minimal palette format, and Supaterm generates the remaining tokens:

```json
{
  "name": "Nightfall",
  "appearance": "dark",
  "canvas": "#1a1b26",
  "accent": "#7aa2f7",
  "colors": {
    "terminalSelection": "#292e42",
    "error": "#f7768e"
  }
}
```

`colors` overrides use the names in the theme editor's advanced view. Include an optional `css` string for [custom CSS](#custom-css). Write updates atomically (temp file + rename) so clients never read a partial file. Invalid files are not published.

### Background image

Place a JPEG, PNG, or WebP file (up to 16 MB) next to a published theme file with the same base name (`nightfall.jpg` beside `nightfall.json`), or ask an agent to set one. Reference it in the theme's CSS:

```css
[data-workspace-area="conversation"] {
  background: var(--theme-background-image) center / cover no-repeat;
}
```

Delete the image file to remove it.
