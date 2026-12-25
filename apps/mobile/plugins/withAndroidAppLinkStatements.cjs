const { AndroidConfig, withAndroidManifest, withStringsXml } = require("expo/config-plugins");

// Chrome's getInstalledRelatedApps reports the app to a site only when the app names that site
// here. Android reads the string as JSON after unescaping it, so its quotes are backslash-escaped.
const STATEMENTS = JSON.stringify([
  {
    relation: ["delegate_permission/common.handle_all_urls"],
    target: { namespace: "web", site: "https://app.supaterm.com" },
  },
]).replaceAll('"', '\\"');

module.exports = function withAndroidAppLinkStatements(config) {
  config = withStringsXml(config, (nextConfig) => {
    nextConfig.modResults = AndroidConfig.Strings.setStringItem(
      [
        AndroidConfig.Resources.buildResourceItem({
          name: "asset_statements",
          value: STATEMENTS,
          translatable: false,
        }),
      ],
      nextConfig.modResults,
    );
    return nextConfig;
  });
  return withAndroidManifest(config, (nextConfig) => {
    AndroidConfig.Manifest.addMetaDataItemToMainApplication(
      AndroidConfig.Manifest.getMainApplicationOrThrow(nextConfig.modResults),
      "asset_statements",
      "@string/asset_statements",
      "resource",
    );
    return nextConfig;
  });
};
