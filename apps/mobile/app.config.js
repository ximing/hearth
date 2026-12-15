const {
  withAndroidManifest,
  withDangerousMod,
} = require("expo/config-plugins");
const { copyFile, mkdir } = require("node:fs/promises");
const { join } = require("node:path");

module.exports = ({ config }) => {
  // React Native resolves the family from assets/fonts on Android.
  config = withDangerousMod(config, [
    "android",
    async (data) => {
      const fonts = join(
        data.modRequest.platformProjectRoot,
        "app/src/main/assets/fonts",
      );
      await mkdir(fonts, { recursive: true });
      for (const name of ["HearthSerif.otf", "OFL.txt"]) {
        await copyFile(
          join(__dirname, "assets/fonts", name),
          join(fonts, name),
        );
      }
      return data;
    },
  ]);
  const local = /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:|\/|$)/.test(
    process.env.EXPO_PUBLIC_API_URL ?? "",
  );
  if (local) {
    config.name = "围炉 · 测试";
    config.android.package = "plus.aimo.hearth.test";
    return withAndroidManifest(config, (data) => {
      data.modResults.manifest.application[0].$[
        "android:usesCleartextTraffic"
      ] = "true";
      return data;
    });
  }
  return config;
};
