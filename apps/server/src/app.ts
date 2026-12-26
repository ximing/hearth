import { readFileSync } from "node:fs";
import { timingSafeEqual } from "node:crypto";
import Fastify from "fastify";
import { sql } from "drizzle-orm";
import { ZodError } from "zod";
import { Fault, type Config } from "./base.js";
import type { Db } from "./db.js";
import type { Storage } from "./storage.js";
import { registerSpaces } from "./spaces.js";
import { registerPhotos } from "./photos.js";
import { registerAccount } from "./account.js";
import { registerNotices } from "./legal.js";
import { registerAuth } from "./auth.js";
import { registerSettings } from "./settings.js";
import { registerConversations } from "./conversations.js";

export function buildApp(db: Db, env: Config, store: Storage) {
  const dir = process.env.ORIGIN_DIR;
  const token = dir ? readFileSync(dir + "/token", "utf8").trim() : "";
  if (dir && !/^[0-9a-f]{64}$/.test(token))
    throw Error("Invalid origin configuration");
  const app = Fastify({
    logger: false,
    bodyLimit: 131072,
    trustProxy: dir ? (_address: string, hop: number) => hop === 0 : false,
    ...(dir
      ? {
          https: {
            key: readFileSync(dir + "/tls.key"),
            cert: readFileSync(dir + "/tls.crt"),
          },
        }
      : {}),
  });
  if (dir) {
    app.addHook("onRequest", async (req, reply) => {
      const presented = req.headers["x-hearth-origin"];
      delete req.headers["x-hearth-origin"];
      if (
        typeof presented !== "string" ||
        Buffer.byteLength(presented) !== token.length ||
        !timingSafeEqual(Buffer.from(presented), Buffer.from(token))
      )
        return reply.code(403).send({ code: "FORBIDDEN" });
    });
  }
  const key = Buffer.from(env.ENCRYPTION_KEY, "hex");
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof Fault)
      return reply
        .code(err.status)
        .send({ code: err.code, message: err.message });
    if (
      err instanceof ZodError ||
      (typeof err === "object" &&
        err &&
        "statusCode" in err &&
        Number(err.statusCode) < 500)
    )
      return reply
        .code(400)
        .send({ code: "INVALID", message: "请检查填写的信息" });
    // Exclude raw errors, request URLs and bodies. Database exceptions can include bound values.
    console.error("API failure", req.routeOptions.url, req.id);
    return reply
      .code(500)
      .send({ code: "SERVER", message: "服务暂时不可用，请稍后重试" });
  });
  registerAuth(app, db, env);
  app.get("/health", async () => {
    await db.execute(sql`SELECT 1`);
    return { ok: true };
  });
  registerAccount(app, db);
  registerNotices(app);
  registerPhotos(app, db);
  registerSpaces(app, db);
  registerSettings(app, db, key);
  registerConversations(app, db, key, store);
  return app;
}
