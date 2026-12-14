const { withAndroidManifest } = require("expo/config-plugins");
module.exports = ({ config }) => {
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
