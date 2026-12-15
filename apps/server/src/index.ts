import "dotenv/config";
import { environment } from "./base.js";
import { buildApp } from "./app.js";
import { connect, migrate } from "./db.js";
import { storage } from "./storage.js";
import { run } from "./worker.js";
import { flushTraces } from "./trace.js";

async function start() {
  const parsed = environment.safeParse(process.env);
  if (!parsed.success) {
    console.error(
      "Invalid settings:",
      parsed.error.issues.map((e) => e.path.join(".")),
    );
    process.exitCode = 1;
    return;
  }
  const env = parsed.data;
  const { db, pool } = connect(env.DATABASE_URL);
  const store = storage(env);
  const app = buildApp(db, env, store);
  try {
    await migrate(db);
    const address = await app.listen({ host: env.HOST, port: env.PORT });
    const stop = run(
      db,
      Buffer.from(env.ENCRYPTION_KEY, "hex"),
      store,
      env.TINGWU_URL_HOURS,
    );
    console.info("Hearth listening", address);
    let closed = false;
    const close = async () => {
      if (closed) return;
      closed = true;
      await app.close();
      await stop();
      await flushTraces();
      store.close();
      await pool.end();
    };
    process.once("SIGTERM", close);
    process.once("SIGINT", close);
  } catch (e) {
    await pool.end();
    store.close();
    throw e;
  }
}
start().catch((e) => {
  console.error("Server startup failed", e.code ?? "unknown");
  process.exitCode = 1;
});
