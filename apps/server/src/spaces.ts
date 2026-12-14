import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Fault, hash, idOf, missing, uid } from "./base.js";
import { first, rows, type Conn, type Db } from "./db.js";
import { photoInput, preparePhoto, photoResponse } from "./photos.js";

const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const input = z
  .object({
    code: z
      .string()
      .max(80)
      .transform((code) => code.toUpperCase().replace(/[\s-]/g, ""))
      .pipe(z.string().regex(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{16}$/)),
  })
  .strict();
const invalid = () =>
  new Fault("INVALID_INVITE", "邀请码无效、已撤销或已过期", 404);
const ids = z.array(uid).max(1000);
const profile = z.object({
  name: z.string().trim().min(1).max(60),
  photo: photoInput.optional(),
});
const create = profile.extend({ conversationIds: ids.default([]) }).strict();
const edit = profile.partial().strict();
const move = z.object({ ids: ids.min(1), spaceId: uid.nullable() }).strict();

type Space = {
  id: string;
  name: string;
  photoId: string | null;
  owner: boolean;
  partnerName: string | null;
  inviteExpiresAt: string | null;
};
async function listing(db: Conn, user: string, id?: string) {
  const result = await rows<Space>(
    db,
    sql`
    SELECT s.id,s.name,s.photo_id AS "photoId",m.slot=1 AS owner,a.name AS "partnerName",
      CASE WHEN m.slot=1 AND i.expires>clock_timestamp() THEN i.expires END AS "inviteExpiresAt"
    FROM space_members m JOIN spaces s ON s.id=m.space_id
    LEFT JOIN space_members other ON other.space_id=s.id AND other.slot<>m.slot
    LEFT JOIN accounts a ON a.id=other.account_id
    LEFT JOIN space_invites i ON i.space_id=s.id
    WHERE m.account_id=${user} ${id ? sql`AND s.id=${id}` : sql.empty()} ORDER BY s.created,s.id`,
  );
  return result.map((s) => ({
    ...s,
    inviteExpiresAt: s.inviteExpiresAt
      ? new Date(s.inviteExpiresAt).toISOString()
      : null,
  }));
}

// The space row serializes invite issuance, withdrawal, acceptance and dissolution.
async function lockOwner(db: Conn, user: string, id: string) {
  const row = await first(
    db,
    sql`SELECT s.id FROM spaces s JOIN space_members m ON s.id=m.space_id
   WHERE s.id=${id} AND m.account_id=${user} AND m.slot=1 FOR UPDATE OF s`,
  );
  if (!row) throw missing();
}
async function lookup(db: Conn, user: string, digest: string, locked = false) {
  const row = await first<{
    id: string;
    name: string;
    owner: string;
    inviterName: string;
  }>(
    db,
    sql`
   SELECT s.id,s.name,m.account_id AS owner,a.name AS "inviterName"
   FROM space_invites i JOIN spaces s ON s.id=i.space_id
   JOIN space_members m ON m.space_id=s.id AND m.slot=1 JOIN accounts a ON a.id=m.account_id
   WHERE i.digest=${digest} AND i.expires>clock_timestamp() ${locked ? sql`FOR UPDATE OF s` : sql.empty()}`,
  );
  if (!row) throw invalid();
  if (row.owner === user)
    throw new Fault("SELF_INVITE", "不能使用自己的邀请码");
  return row;
}

// Explicit capture-time selection only. Lock through insertion. If a leave wins first,
// an old id resolves to null. Otherwise the FK clears the id, even mid-upload.
export async function destination(
  db: Conn,
  user: string,
  requested?: string | null,
) {
  if (!requested) return null;
  const row = await first<{ id: string }>(
    db,
    sql`SELECT s.id FROM spaces s JOIN space_members m ON m.space_id=s.id
   WHERE s.id=${requested} AND m.account_id=${user} FOR KEY SHARE OF s`,
  );
  return row?.id ?? null;
}

// Unlike background uploads, explicit batch moves must fail if any source or target is unavailable.
async function relocate(
  db: Conn,
  user: string,
  chosen: string[],
  target: string | null,
) {
  if (target && !(await destination(db, user, target))) throw missing();
  const unique = Array.from(new Set(chosen.map((id) => id.toLowerCase())));
  if (!unique.length) return;
  const records = await rows(
    db,
    sql`SELECT id FROM conversations WHERE id IN ${unique}
    AND owner=${user} AND NOT deleted AND uploaded ORDER BY id FOR UPDATE`,
  );
  if (records.length !== unique.length) throw missing();
  await db.execute(sql`UPDATE conversations SET space_id=${target},updated_at=now()
    WHERE id IN ${unique} AND owner=${user} AND NOT deleted AND uploaded`);
}

export function registerSpaces(app: FastifyInstance, db: Db) {
  const windows = new Map<string, { until: number; count: number }>();
  function limit(req: FastifyRequest) {
    const now = Date.now();
    if (windows.size > 512)
      for (const [id, r] of windows) if (r.until <= now) windows.delete(id);
    for (const [key, max] of [
      [req.userId, 20],
      ["ip:" + req.ip, 100],
    ] as const) {
      const r = windows.get(key);
      if (!r || r.until <= now)
        windows.set(key, { count: 1, until: now + 60_000 });
      else if (++r.count > max)
        throw new Fault("INVITE_LIMIT", "操作过于频繁，请稍后再试", 429);
    }
  }
  const base = "/api/spaces",
    path = base + "/:id",
    invite = path + "/invite";
  app.get(base, (req) => listing(db, req.userId));
  app.get(path + "/photo", async (req) =>
    photoResponse(
      await first(
        db,
        sql`
   SELECT s.photo_id AS "photoId",s.photo FROM spaces s JOIN space_members m ON s.id=m.space_id
   WHERE s.id=${idOf(req.params)} AND m.account_id=${req.userId}`,
      ),
    ),
  );
  // 80 KiB JPEG as base64 and 1,000 selected UUIDs together exceed the global 128 KiB limit.
  app.post(base, { bodyLimit: 160 * 1024 }, async (req) => {
    const spec = create.parse(req.body);
    const photo = await preparePhoto(spec.photo ?? null);
    const id = randomUUID();
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`INSERT INTO spaces(id,name,photo_id,photo) VALUES(${id},${spec.name},${photo.photoId},${photo.bytes})`,
      );
      await tx.execute(
        sql`INSERT INTO space_members(account_id,space_id,slot) VALUES(${req.userId},${id},1)`,
      );
      await relocate(tx, req.userId, spec.conversationIds, id);
      return (await listing(tx, req.userId, id))[0];
    });
  });
  app.patch(path, async (req) => {
    const id = idOf(req.params);
    const spec = edit.parse(req.body);
    if (!spec.name && spec.photo === undefined)
      throw new Fault("NO_CHANGES", "请输入名称或选择头像");
    const next =
      spec.photo === undefined ? undefined : await preparePhoto(spec.photo);
    return db.transaction(async (tx) => {
      await lockOwner(tx, req.userId, id);
      const photo = next
        ? sql`,photo_id=${next.photoId},photo=${next.bytes}`
        : sql.empty();
      await tx.execute(
        sql`UPDATE spaces SET name=coalesce(${spec.name ?? null},name)${photo} WHERE id=${id}`,
      );
      return (await listing(tx, req.userId, id))[0];
    });
  });
  app.post(invite, async (req) => {
    limit(req);
    const id = idOf(req.params);
    return db.transaction(async (tx) => {
      await lockOwner(tx, req.userId, id);
      if (
        await first(
          tx,
          sql`SELECT 1 FROM space_members WHERE space_id=${id} AND slot=2`,
        )
      )
        throw new Fault("SPACE_FULL", "当前空间已有两人", 409);
      // 16 independent base32 symbols. Only the digest goes to the database.
      const code = Array.from(randomBytes(16), (b) => alphabet[b & 31]).join(
        "",
      );
      const row = await first<{ expires: Date }>(
        tx,
        sql`INSERT INTO space_invites(space_id,digest,expires)
       VALUES(${id},${hash(code)},clock_timestamp()+interval '24 hours')
       ON CONFLICT(space_id) DO UPDATE SET digest=excluded.digest,expires=excluded.expires RETURNING expires`,
      );
      return { code, expiresAt: new Date(row!.expires).toISOString() };
    });
  });
  app.delete(invite, (req) =>
    db.transaction(async (tx) => {
      const id = idOf(req.params);
      await lockOwner(tx, req.userId, id);
      await tx.execute(sql`DELETE FROM space_invites WHERE space_id=${id}`);
      return { ok: true };
    }),
  );
  app.post(base + "/preview", async (req) => {
    limit(req);
    const { name, inviterName } = await lookup(
      db,
      req.userId,
      hash(input.parse(req.body).code),
    );
    return { name, inviterName };
  });
  app.post(base + "/join", async (req) => {
    limit(req);
    const digest = hash(input.parse(req.body).code);
    return db.transaction(async (tx) => {
      const { id } = await lookup(tx, req.userId, digest, true);
      // Preview grants no access. After locking the space, recheck expiration and rotation.
      const used = await first(
        tx,
        sql`DELETE FROM space_invites WHERE space_id=${id}
       AND digest=${digest} AND expires>clock_timestamp() RETURNING space_id`,
      );
      if (!used) throw invalid();
      const joined = await first(
        tx,
        sql`INSERT INTO space_members(space_id,account_id,slot)
       VALUES(${id},${req.userId},2) ON CONFLICT DO NOTHING RETURNING space_id`,
      );
      if (!joined) throw invalid();
      return (await listing(tx, req.userId, id))[0];
    });
  });
  app.delete(path, async (req) => {
    // A departed pair cannot pick up its old records through any future invitation.
    const removed = await first(
      db,
      sql`DELETE FROM spaces s WHERE s.id=${idOf(req.params)}
     AND EXISTS(SELECT 1 FROM space_members WHERE space_id=s.id AND account_id=${req.userId})
     RETURNING s.id`,
    );
    if (!removed) throw missing();
    return { ok: true };
  });
  app.post("/api/conversations/move", (req) =>
    db.transaction(async (tx) => {
      const m = move.parse(req.body);
      await relocate(tx, req.userId, m.ids, m.spaceId);
      return { ok: true };
    }),
  );
}
