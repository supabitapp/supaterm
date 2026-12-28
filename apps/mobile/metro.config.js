const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const config = require("./metro.base.js");

const workspaceRoot = path.resolve(__dirname, "../..");
const generatedLicenseModuleRoot =
  config.resolver.extraNodeModules["@supaterm/mobile-third-party-licenses"];
const licenseGeneratorSource = path.join(
  workspaceRoot,
  "scripts",
  "lib",
  "third-party-licenses.ts",
);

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
]).then(() => config);
