import "dotenv/config";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { randomUUID } from "node:crypto";
import { parse } from "dotenv";
import { connect } from "./db.js";
import { uid, environment } from "./base.js";
import { change, provider, speech } from "./settings.js";
async function main() {
  const id = uid.parse(process.argv[2]);
  const env = environment.parse(process.env);
  const filename = homedir() + "/.config/hearth/aliyun.env";
  if ((statSync(filename).mode & 0o077) !== 0)
    throw Error("credential permissions");
  const cfg = parse(readFileSync(filename));
  const {
    TINGWU_APP_KEY: appKey,
    ALIBABA_CLOUD_ACCESS_KEY_ID: accessKeyId,
    ALIBABA_CLOUD_ACCESS_KEY_SECRET: accessKeySecret,
    DASHSCOPE_API_KEY: apiKey,
  } = cfg;
  const ting = !!(appKey && accessKeyId && accessKeySecret);
  if (!ting && !apiKey) throw Error("missing config");
  const { db, pool } = connect(env.DATABASE_URL);
  try {
    await change(db, Buffer.from(env.ENCRYPTION_KEY, "hex"), id, (s) => {
      if (ting)
        s.speech = speech.parse({ appKey, accessKeyId, accessKeySecret });
      if (apiKey) {
        const url = "https://dashscope.aliyuncs.com/compatible-mode/v1";
        const label = "阿里云百炼";
        const model = "qwen-plus-2025-12-01";
        let p = s.providers.find((p) => p.baseUrl === url && p.label === label);
        if (!p) {
          p = {
            ...provider.parse({ label, baseUrl: url, models: [model], apiKey }),
            id: randomUUID(),
          };
          s.providers.push(p);
        } else p.apiKey = provider.shape.apiKey.parse(apiKey);
        if (!s.route) s.route = { providerId: p.id, model: p.models[0] };
      }
    });
    console.info("Personal settings saved", { speech: ting, model: !!apiKey });
  } finally {
    await pool.end();
  }
}
main().catch(() => {
  console.error(
    "Cannot apply credentials. Verify target Hearth account UUID, private file permissions (0600), environment and database.",
  );
  process.exitCode = 1;
});
