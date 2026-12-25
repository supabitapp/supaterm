import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const scriptDirectory = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const appDirectory = NodePath.resolve(scriptDirectory, "..");
const repositoryRoot = NodePath.resolve(appDirectory, "../..");
const outputDirectory = NodePath.join(appDirectory, "assets/context-chip-icons");
const generatedModulePath = NodePath.join(appDirectory, "src/lib/contextChipIcons.generated.ts");
const providerModulePath = NodePath.join(appDirectory, "src/lib/providerChipIcons.generated.ts");

const requireFromScripts = NodeModule.createRequire(
  NodePath.join(repositoryRoot, "scripts/package.json"),
);
const sharp = requireFromScripts("sharp");
const icons = await import(
  NodeURL.pathToFileURL(NodePath.join(repositoryRoot, "packages/icons/src/nodes.ts")).href
);
const { claudeIcon, openAIIcon, providerClients } = await import(
  NodeURL.pathToFileURL(
    NodePath.join(repositoryRoot, "packages/client-runtime/src/providerClients.ts"),
  ).href
);

const chipIcons = [
  "bot",
  "circle",
  "circle-check",
  "circle-dashed",
  "circle-dot",
  "circle-slash",
  "film",
  "git-merge",
  "git-pull-request",
  "git-pull-request-closed",
  "git-pull-request-draft",
  "image",
  "lock",
  "message-circle",
  "messages-square",
  "mouse-pointer-click",
  "quote",
  "server",
  "terminal",
];

const exportName = (token) =>
  token
    .split("-")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");

function iconSvg(node) {
  return `<svg viewBox="0 0 24 24" ${icons.ICON_SVG_ROOT_ATTRIBUTES}>${icons.iconSvgElements(node)}</svg>`;
}

function androidPath(path) {
  if (path.strokeDasharray) throw new Error("Android vector drawables cannot draw dashed strokes");
  const attributes = {
    pathData: path.d,
    ...(path.fill === "none" ? {} : { fillColor: "#FFFFFFFF" }),
    ...(path.fillRule ? { fillType: "evenOdd" } : {}),
    ...(path.stroke
      ? {
          strokeColor: "#FFFFFFFF",
          strokeWidth: path.strokeWidth,
          strokeLineCap: path.strokeLinecap,
          strokeLineJoin: path.strokeLinejoin,
        }
      : {}),
    ...(path.strokeOpacity ? { strokeAlpha: path.strokeOpacity } : {}),
  };
  return `    <path ${Object.entries(attributes)
    .map(([name, value]) => `android:${name}="${value}"`)
    .join(" ")} />`;
}

async function renderIcon(token, svg) {
  const sized = svg
    .replace(/^<svg[^>]*?>/, (tag) =>
      tag
        .replace(/ (?:width|height)="[^"]*"/g, "")
        .replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" '),
    )
    .replaceAll("currentColor", "#ffffff");
  await sharp(Buffer.from(sized), { density: 72 * (64 / 24) })
    .resize(64, 64)
    .png()
    .toFile(NodePath.join(outputDirectory, `${token}.png`));
}

NodeFS.rmSync(outputDirectory, { recursive: true, force: true });
NodeFS.mkdirSync(outputDirectory, { recursive: true });

for (const token of chipIcons) {
  const node = icons[exportName(token)];
  if (!node) throw new Error(`@supaterm/icons has no ${exportName(token)} for the ${token} chip`);
  await renderIcon(token, iconSvg(node));
}
await renderIcon("skill", iconSvg(icons.Box));

const providerIcons = new Map([
  ["codex", openAIIcon],
  ["claudeAgent", claudeIcon],
  ...providerClients.definitions.flatMap((client) =>
    client.icon ? [[client.driverKind, client.icon]] : [],
  ),
]);
const objectKey = (key) => (/^\w+$/.test(key) ? key : `"${key}"`);
const providerToken = (driver) => `provider-${driver}`;
for (const [driver, icon] of providerIcons) {
  const paths = icon.paths
    .filter((path) => !path.fill)
    .map((path) => `<path d="${path.d}"${path.fillRule ? ` fill-rule="${path.fillRule}"` : ""}/>`);
  await renderIcon(
    providerToken(driver),
    `<svg viewBox="${icon.viewBox}" fill="currentColor">${paths.join("")}</svg>`,
  );
}
const antigravity = await sharp(NodePath.join(appDirectory, "assets/antigravity.png"))
  .resize(64, 64)
  .ensureAlpha()
  .extractChannel("alpha")
  .toBuffer();
await sharp({ create: { width: 64, height: 64, channels: 3, background: "#ffffff" } })
  .joinChannel(antigravity)
  .png()
  .toFile(NodePath.join(outputDirectory, `${providerToken("antigravity")}.png`));

const providerDrivers = [...providerIcons.keys(), "antigravity"].sort();
NodeFS.writeFileSync(
  providerModulePath,
  `export const PROVIDER_CHIP_ICONS = {\n${providerDrivers
    .map((driver) => `  ${objectKey(driver)}: "${providerToken(driver)}",`)
    .join("\n")}\n} as const;\n`,
);

const tokens = [...chipIcons, "skill", ...providerDrivers.map(providerToken)].sort();
const generatedSource = `import type { ImageSourcePropType } from "react-native";\n\nexport const CONTEXT_CHIP_ICON_SOURCES = {\n${tokens
  .map((token) => `  ${objectKey(token)}: require("../../assets/context-chip-icons/${token}.png"),`)
  .join("\n")}\n} as const satisfies Readonly<Record<string, ImageSourcePropType>>;\n`;
NodeFS.writeFileSync(generatedModulePath, generatedSource);

const widgetStatus =
  "modules/supaterm-widget-expiry/android/src/main/res/drawable/supaterm_widget_status";
for (const [path, node] of Object.entries({
  "assets/icons/compose": icons.SquarePen,
  "assets/icons/delete": icons.Trash,
  "assets/icons/chevron-down": icons.ChevronDown,
  [`${widgetStatus}_approval`]: icons.ShieldAlert,
  [`${widgetStatus}_user_input`]: icons.MessageCircleQuestion,
  [`${widgetStatus}_failed`]: icons.CircleAlert,
  [`${widgetStatus}_completed`]: icons.CircleCheck,
  [`${widgetStatus}_working`]: icons.LoaderCircle,
  [`${widgetStatus}_stale`]: icons.CloudOff,
})) {
  NodeFS.writeFileSync(
    NodePath.join(appDirectory, `${path}.xml`),
    `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp"
    android:viewportWidth="24" android:viewportHeight="24">
${icons.iconPaths(node).map(androidPath).join("\n")}
</vector>
`,
  );
}
for (const [path, node] of [
  ["assets/icons/file-diff", icons.Diff],
  ["assets/icons/bot", icons.Bot],
  ["modules/supaterm-native-controls/ios/Resources/Icons/pull-request", icons.GitPullRequest],
]) {
  const svg = iconSvg(node).replaceAll("currentColor", "#000000");
  for (const scale of [1, 2, 3]) {
    const suffix = scale === 1 ? "" : `@${scale}x`;
    await sharp(Buffer.from(svg))
      .resize(24 * scale, 24 * scale)
      .png()
      .toFile(NodePath.join(appDirectory, `${path}${suffix}.png`));
  }
}
