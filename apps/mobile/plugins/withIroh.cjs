const { withDangerousMod } = require("expo/config-plugins");
const { ensureNative } = require("../modules/supaterm-iroh/scripts/native.cjs");

module.exports = function withIroh(config) {
  for (const platform of ["ios", "android"]) {
    config = withDangerousMod(config, [
      platform,
      (next) => {
        ensureNative(platform);
        return next;
      },
    ]);
  }
  return config;
};
