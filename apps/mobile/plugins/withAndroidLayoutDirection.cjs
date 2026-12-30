const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

module.exports = function withAndroidLayoutDirection(config) {
  return withAndroidManifest(config, (nextConfig) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(nextConfig.modResults);
    application.$["android:supportsRtl"] = "false";
    return nextConfig;
  });
};
