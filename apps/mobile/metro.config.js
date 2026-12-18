const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { getDefaultConfig } = require("expo/metro-config");
const { withUniwindConfig } = require("uniwind/metro");
const extraThemes = require("./generated-uniwind-theme-names.json");

/** @type {import("expo/metro-config").MetroConfig} */
const config = getDefaultConfig(__dirname);
const workspaceRoot = path.resolve(__dirname, "../..");
const expoPackagePath = fs.realpathSync(require.resolve("expo/package.json"));
const relativeExpoPackagePath = path.relative(workspaceRoot, expoPackagePath);
// Expo builds lazy chunk URLs relative to the server root, so packages in pnpm's
// global virtual store get `/../` URLs that normalize to the wrong file.
if (
  relativeExpoPackagePath.startsWith(`..${path.sep}`) ||
  path.isAbsolute(relativeExpoPackagePath)
) {
  process.env.EXPO_NO_METRO_LAZY ??= "1";
}
const generatedLicenseModuleRoot = path.join(__dirname, ".generated", "third-party-licenses");
const licenseGeneratorSource = path.join(
  workspaceRoot,
  "scripts",
  "lib",
  "third-party-licenses.ts",
);
const escapedWorkspaceRoot = workspaceRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const generatedDeviceStreamRoot = path.join(__dirname, ".generated", "device-stream");
const generatedMermaidWorkletRoot = path.join(__dirname, ".generated", "mermaid-worklet");
const generatedPreviewStreamRoot = path.join(__dirname, ".generated", "preview-stream");

// Expo turns inline requires off. Our own sources opt back in so an import evaluates at its first
// use, not at launch. Side-effect imports (`import "x"`) stay in place, and index.ts sits outside
// these roots, so it still orders the polyfills and early startup.
const inlinedSourceRoots = [path.join(__dirname, "src"), path.join(workspaceRoot, "packages")];
const isInlinedSource = (filePath) =>
  /\.tsx?$/.test(filePath) &&
  !filePath.includes(`${path.sep}node_modules${path.sep}`) &&
  inlinedSourceRoots.some((root) => filePath.startsWith(root + path.sep));

// Metro checks `filePath in blockList`; every trap answers the same so a lookup style change cannot
// inline the whole graph.
const notInlined = new Proxy(
  {},
  {
    has: (_target, filePath) => !isInlinedSource(String(filePath)),
    get: (_target, filePath) => (isInlinedSource(String(filePath)) ? undefined : true),
    getOwnPropertyDescriptor: (_target, filePath) =>
      isInlinedSource(String(filePath))
        ? undefined
        : { value: true, enumerable: true, configurable: true },
  },
);
const expoTransformOptions = config.transformer.getTransformOptions;

config.transformer = {
  ...config.transformer,
  getTransformOptions: async (...args) => {
    const base = await expoTransformOptions(...args);
    return {
      ...base,
      transform: {
        ...base.transform,
        inlineRequires: { blockList: notInlined },
        nonInlinedRequires: [
          // Metro's defaults, which this list replaces.
          "React",
          "react",
          "react/jsx-dev-runtime",
          "react/jsx-runtime",
          "react-compiler-runtime",
          "react-native",
          // Importing these installs handlers or native state.
          "expo",
          "expo-asset",
          "expo-task-manager",
          "expo-notifications",
          "react-native-gesture-handler",
          "react-native-reanimated",
          "react-native-worklets",
        ],
      },
    };
  },
};

config.resolver = {
  ...config.resolver,
  blockList: [
    ...(Array.isArray(config.resolver?.blockList)
      ? config.resolver.blockList
      : config.resolver?.blockList
        ? [config.resolver.blockList]
        : []),
    new RegExp(`${escapedWorkspaceRoot}[/\\\\]\\.supaterm[/\\\\].*`),
  ],
  extraNodeModules: {
    ...config.resolver?.extraNodeModules,
    "@supaterm/mobile-third-party-licenses": generatedLicenseModuleRoot,
    "@supaterm/mobile-device-stream": generatedDeviceStreamRoot,
    "@supaterm/mobile-mermaid-worklet": generatedMermaidWorkletRoot,
    "@supaterm/mobile-preview-stream": generatedPreviewStreamRoot,
  },
  // Inlined requires resolve with the `require` condition, which some of our packages do not
  // export (`@supaterm/shared/themePalettes`), so our sources keep resolving as imports.
  resolveRequest: (context, moduleName, platform) =>
    context.resolveRequest(
      isInlinedSource(context.originModulePath) ? { ...context, isESMImport: true } : context,
      moduleName,
      platform,
    ),
};

async function writeFileIfChanged(filePath, contents) {
  try {
    if ((await fs.promises.readFile(filePath, "utf8")) === contents) return;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  await fs.promises.writeFile(filePath, contents, "utf8");
}

async function generateMobileThirdPartyLicenses() {
  await fs.promises.mkdir(generatedLicenseModuleRoot, { recursive: true });
  const generatorVersion = (await fs.promises.stat(licenseGeneratorSource)).mtimeMs;
  const { generateThirdPartyLicenseManifest } = await import(
    `${pathToFileURL(licenseGeneratorSource).href}?version=${String(generatorVersion)}`
  );
  const manifest = await generateThirdPartyLicenseManifest({
    configFile: path.join(workspaceRoot, "third-party-licenses.config.json"),
    packageManifests: [{ bundle: "mobile", path: path.join(__dirname, "package.json") }],
  });

  await Promise.all([
    writeFileIfChanged(
      path.join(generatedLicenseModuleRoot, "index.js"),
      `module.exports = ${JSON.stringify(manifest)};\n`,
    ),
    writeFileIfChanged(
      path.join(generatedLicenseModuleRoot, "package.json"),
      '{"main":"index.js"}\n',
    ),
  ]);
}

async function prepareStreamScripts() {
  const { generateDeviceStreamScript, generatePreviewStreamScript } = await import(
    pathToFileURL(path.join(__dirname, "scripts", "generate-device-stream.mts")).href
  );
  const generateAll = () =>
    Promise.all([generateDeviceStreamScript(), generatePreviewStreamScript()]);
  await generateAll();
  if (process.env.NODE_ENV !== "production") {
    let rebuild = Promise.resolve();
    for (const [directory, files, generate] of [
      [
        "apps/mobile/src/features/devices",
        ["device-stream.browser.ts"],
        generateDeviceStreamScript,
      ],
      [
        "apps/mobile/src/features/browser",
        ["preview-stream.browser.ts"],
        generatePreviewStreamScript,
      ],
      ["packages/client-runtime/src/device", ["stream.ts", "hubAccess.ts"], generateAll],
      [
        "packages/client-runtime/src/preview",
        ["serverBrowserStream.ts"],
        generatePreviewStreamScript,
      ],
    ]) {
      fs.watch(path.join(workspaceRoot, directory), { persistent: false }, (_event, filename) => {
        if (filename && !files.includes(String(filename))) return;
        rebuild = rebuild
          .then(generate)
          .then(() => undefined)
          .catch((error) => {
            console.error("Could not rebuild a WebView stream script:", error);
          });
      });
    }
  }
}

async function prepareMermaidWorklet() {
  const { generateMermaidWorklet } = await import(
    pathToFileURL(path.join(__dirname, "scripts", "generate-mermaid-worklet.mts")).href
  );
  await generateMermaidWorklet();
  if (process.env.NODE_ENV !== "production") {
    let rebuild = Promise.resolve();
    fs.watch(
      path.join(workspaceRoot, "packages/mermaid/src"),
      { persistent: false, recursive: true },
      (_event, filename) => {
        if (filename && !String(filename).endsWith(".ts")) return;
        rebuild = rebuild
          .then(() => generateMermaidWorklet())
          .catch((error) => {
            console.error("Could not rebuild the Mermaid worklet:", error);
          });
      },
    );
  }
}

module.exports = Promise.all([
  generateMobileThirdPartyLicenses(),
  prepareStreamScripts(),
  prepareMermaidWorklet(),
]).then(() =>
  withUniwindConfig(config, {
    cssEntryFile: "./global.css",
    extraThemes,
    polyfills: { rem: 14 },
  }),
);
