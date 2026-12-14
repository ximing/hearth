import Fastify from "fastify";
import { sql } from "drizzle-orm";
import { ZodError } from "zod";
import { Fault, type Config } from "./base.js";
import type { Db } from "./db.js";
import type { Storage } from "./storage.js";
import { registerAuth } from "./auth.js";
import { registerSettings } from "./settings.js";
import { registerConversations } from "./conversations.js";

export function buildApp(db: Db, env: Config, store: Storage) {
  const app = Fastify({ logger: false, bodyLimit: 131072 });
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
  registerSettings(app, db, key);
  registerConversations(app, db, key, store);
  return app;
}
