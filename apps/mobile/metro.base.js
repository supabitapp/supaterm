const fs = require("node:fs");
const path = require("node:path");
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
const escapedWorkspaceRoot = workspaceRoot.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const generatedDeviceStreamRoot = path.join(__dirname, ".generated", "device-stream");
const generatedMermaidWorkletRoot = path.join(__dirname, ".generated", "mermaid-worklet");
const generatedPreviewStreamRoot = path.join(__dirname, ".generated", "preview-stream");
const generatedBuildInfoRoot = path.join(__dirname, ".generated", "build-info");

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
    "@supaterm/mobile-build-info": generatedBuildInfoRoot,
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

// Load a module where it is first used, so a launch evaluates what Home needs and no other screen.
// What acts when it loads needs a bare import (`import "./x"`) in a file that imports nothing else
// from it, or Metro joins the two. Packages load as before: some depend on it, and a lookup at each
// use slows Effect's hot loops by 40%.
const installedPackages = `${path.sep}node_modules${path.sep}`;
const { getTransformOptions } = config.transformer;
config.transformer = {
  ...config.transformer,
  getTransformOptions: async (...args) => {
    const options = await getTransformOptions(...args);
    return {
      ...options,
      transform: {
        ...options.transform,
        // Metro only asks whether a file's path is in the list.
        inlineRequires: {
          blockList: new Proxy({}, { has: (_list, file) => file.includes(installedPackages) }),
        },
      },
    };
  },
};

module.exports = withUniwindConfig(config, {
  cssEntryFile: "./global.css",
  extraThemes,
  polyfills: { rem: 14 },
});
