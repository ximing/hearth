import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { denied, Fault, hash, uid } from "./base.js";
import { first, type Db } from "./db.js";
import type { Storage } from "./storage.js";

const closure = z
  .object({
    accountId: uid,
    confirmation: z.literal("注销围炉"),
  })
  .strict();

export function registerAccount(app: FastifyInstance, db: Db) {
  app.post("/api/account/close", async (req) => {
    const { accountId } = closure.parse(req.body);
    if (accountId !== req.userId)
      throw new Fault("ACCOUNT_CHANGED", "请核对当前围炉账号", 409);
    const tokenHash = hash(req.headers.authorization!.slice(7));
    await db.transaction(async (tx) => {
      // Lock the account before collecting its objects. New FK references must wait.
      const row = await first(
        tx,
        sql`SELECT id FROM accounts WHERE id=${accountId} FOR UPDATE`,
      );
      if (!row) throw denied();
      const session = await first(
        tx,
        sql`SELECT 1 FROM sessions
        WHERE owner=${accountId} AND digest=${tokenHash} AND expires>clock_timestamp() FOR UPDATE`,
      );
      if (!session) throw denied();

      // Either participant leaving dissolves the space. ON DELETE SET NULL
      // returns the other author's conversations to their personal collection.
      await tx.execute(sql`DELETE FROM spaces WHERE id IN
        (SELECT space_id FROM space_members WHERE account_id=${accountId})`);
      // Preserve only random object keys. Never perform network I/O while
      // locks are held, or forget about the files if the process crashes.
      await tx.execute(sql`WITH removed AS (
        DELETE FROM conversations WHERE owner=${accountId} RETURNING object_key
      ) INSERT INTO discarded_audio(object_key) SELECT object_key FROM removed`);
      // Also cascades to settings, family, sessions, login codes and summary history.
      await tx.execute(sql`DELETE FROM accounts WHERE id=${accountId}`);
    });
    return { closed: true };
  });
}

// Durable object cleanup. A signed upload can still land in staging for 15
// minutes. Claim with a timeout, clear immediately, then repeat after expiry.
export async function discardAudio(db: Db, storage: Storage): Promise<boolean> {
  const job = await first<{
    object_key: string;
    final: boolean;
    lease: string;
  }>(
    db,
    sql`
    WITH next AS (
      SELECT object_key FROM discarded_audio WHERE due<=now()
      ORDER BY due,object_key LIMIT 1 FOR UPDATE SKIP LOCKED
    ) UPDATE discarded_audio d SET due=now()+interval '3 minutes',lease=gen_random_uuid()
    FROM next WHERE d.object_key=next.object_key
    RETURNING d.object_key,d.lease,d.sweep_after<=now() AS final`,
  );
  if (!job) return false;
  await storage.clear(job.object_key);
  const claim = sql`object_key=${job.object_key} AND lease=${job.lease}`;
  await db.execute(
    job.final
      ? sql`DELETE FROM discarded_audio WHERE ${claim}`
      : sql`UPDATE discarded_audio SET due=sweep_after,lease=NULL WHERE ${claim}`,
  );
  return true;
}
