const { readFileSync } = require("node:fs");
const dir = process.env.ORIGIN_DIR;
const options = dir
  ? {
      ca: readFileSync(dir + "/tls.crt"),
      servername: process.env.ORIGIN_NAME,
      headers: {
        "X-Hearth-Origin": readFileSync(dir + "/token", "utf8").trim(),
      },
    }
  : {};
require(dir ? "node:https" : "node:http")
  .get(
    {
      hostname: "127.0.0.1",
      port: process.env.PORT || 13210,
      path: "/health",
      ...options,
    },
    (res) => {
      res.resume();
      process.exitCode = res.statusCode === 200 ? 0 : 1;
    },
  )
  .on("error", () => {
    process.exitCode = 1;
  })
  .setTimeout(5500, function () {
    this.destroy();
  });
