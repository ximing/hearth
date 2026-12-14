import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { type Db, type Conn, first, rows } from "./db.js";
import { Fault, missing, idOf, uid } from "./base.js";
import { readSettings } from "./settings.js";
import {
  listMembers,
  readable,
  visibleTo,
  item,
  get,
  detail,
  target,
  due,
  type Conversation,
} from "./state.js";
import type { Storage } from "./storage.js";

import { destination } from "./spaces.js";
import { photoInput, preparePhoto } from "./photos.js";
const graphemes = new Intl.Segmenter("zh", { granularity: "grapheme" });
const member = z.object({
  name: z.string().trim().min(1).max(60),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  avatar: z
    .string()
    .trim()
    .max(100)
    .refine((s) => [...graphemes.segment(s)].length <= 1),
  photo: photoInput.optional(),
});
const title = z.string().trim().max(200);
const create = z.object({
  id: uid,
  title,
  startedAt: z.string().datetime({ offset: true }),
  durationMs: z.number().int().min(1).max(86400000),
  memberIds: z.array(uid).max(100),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(1024 * 1024 * 1024),
  settingsVersion: uid.nullable(),
  spaceId: uid.nullish(),
  md5: z
    .string()
    .regex(/^[a-f0-9]{32}$/i)
    .nullish(),
});
const memberId = uid.nullable();
const edit = z.union([
  z.object({ speaker: z.string(), memberId }).strict(),
  z
    .object({
      sentenceId: z.string(),
      memberId: memberId.optional(),
      text: z.string().trim().min(1).max(8192).optional(),
    })
    .strict(),
  z.object({ title }).strict(),
]);
async function requireMember(db: Conn, user: string, id: string) {
  if (
    !(await first(
      db,
      sql`SELECT id FROM members WHERE id=${id} AND owner=${user} FOR SHARE`,
    ))
  )
    throw missing();
}
export function registerConversations(
  app: FastifyInstance,
  db: Db,
  key: Buffer,
  store: Storage,
) {
  const members = "/api/members",
    base = "/api/conversations",
    path = base + "/:id";
  app.get(members, (req) => listMembers(db, req.userId));
  app.post(members, async (req) => {
    const m = member.strict().parse(req.body);
    const { photoId, bytes } = await preparePhoto(m.photo ?? null);
    return first(
      db,
      sql`INSERT INTO members(owner,name,avatar,color,photo_id,photo)
          VALUES(${req.userId},${m.name},${m.avatar},${m.color},${photoId},${bytes})
          RETURNING id,name,avatar,color,photo_id AS "photoId"`,
    );
  });
  app.patch(members + "/:id", async (req) => {
    const m = member.partial().strict().parse(req.body);
    const id = idOf(req.params);
    if (m.photo !== undefined) await requireMember(db, req.userId, id);
    const next =
      m.photo === undefined ? undefined : await preparePhoto(m.photo);
    const updatePhoto = next
      ? sql`,photo_id=${next.photoId},photo=${next.bytes}`
      : sql.empty();
    const result = await first(
      db,
      sql`UPDATE members SET name=coalesce(${m.name ?? null},name),
    color=coalesce(${m.color ?? null},color),avatar=coalesce(${m.avatar ?? null},avatar)
    ${updatePhoto}
    WHERE id=${id} AND owner=${req.userId} RETURNING id,name,avatar,color,photo_id AS "photoId"`,
    );
    if (!result) throw missing();
    return result;
  });
  app.delete(members + "/:id", (req) =>
    db.transaction(async (tx) => {
      const id = idOf(req.params);
      await tx.execute(
        sql`DELETE FROM members WHERE id=${id} AND owner=${req.userId}`,
      );
      await tx.execute(sql`UPDATE conversations SET member_ids=member_ids-${id}::text,
     sentences=COALESCE((select jsonb_agg(case when l->>'memberId'=${id} then l||'{"memberId":null,"override":false}'::jsonb else l end)
       from jsonb_array_elements(sentences) l),'[]'::jsonb),updated_at=now()
     WHERE owner=${req.userId} AND member_ids ? ${id}`);
      return { ok: true };
    }),
  );
  app.get(base, async (req) =>
    (
      await rows<Conversation>(
        db,
        sql`SELECT c.id,c.owner,c.space_id,s.name AS space_name,a.name AS owner_name,c.title,c.started_at,c.duration_ms,c.member_ids,c.status,c.error,c.updated_at,c.stale
    FROM conversations c JOIN accounts a ON c.owner=a.id LEFT JOIN spaces s ON c.space_id=s.id
    WHERE NOT c.deleted AND ${visibleTo(req.userId, z.object({ shared: z.string().optional() }).parse(req.query).shared === "1")}
    ORDER BY c.started_at DESC`,
      )
    ).map((c) => item(c, req.userId)),
  );
  app.get(path, async (req) =>
    detail(db, await readable(db, req.userId, idOf(req.params)), req.userId),
  );
  app.post(base, (req) =>
    db.transaction(async (tx) => {
      const m = create.parse(req.body);
      const spaceId = await destination(tx, req.userId, m.spaceId);
      const members = (await listMembers(tx, req.userId)).map((p) => p.id);
      const ids = Array.from(
        new Set(m.memberIds.filter((id) => members.includes(id))),
      );
      const name = m.title || "围炉时光";
      await tx.execute(sql`INSERT INTO conversations(id,owner,title,started_at,duration_ms,member_ids,object_key,size_bytes,md5,status,config,space_id)
     VALUES (${m.id},${req.userId},${name},${m.startedAt},${m.durationMs},${JSON.stringify(ids)}::jsonb,
       ${randomUUID() + ".m4a"},${m.sizeBytes},${m.md5?.toLowerCase() ?? null},'uploading',${m.settingsVersion},${spaceId})
     ON CONFLICT(id) DO NOTHING`);
      const c = await get(tx, req.userId, m.id, true);
      if (!c.uploaded)
        await tx.execute(
          sql`UPDATE conversations SET updated_at=now() WHERE id=${c.id}`,
        );
      if (c.size_bytes !== m.sizeBytes)
        throw new Fault("SIZE_CHANGED", "录音长度发生变化", 409);
      return {
        conversation: await detail(tx, c),
        uploadUrl: c.uploaded
          ? null
          : await store.upload(c.object_key, c.size_bytes),
      };
    }),
  );
  app.post(path + "/complete", (req) =>
    db.transaction(async (tx) => {
      const c = await get(tx, req.userId, idOf(req.params), true);
      if (!c.uploaded) {
        await store.verify(c.object_key, c.size_bytes, c.md5);
        const settings = await readSettings(tx, key, c.owner);
        const status = target(settings, c.config, false);
        await tx.execute(
          sql`UPDATE conversations SET uploaded=true,status=${status},due=${due(status)},updated_at=now() WHERE id=${c.id}`,
        );
      }
      return detail(tx, await get(tx, c.owner, c.id));
    }),
  );
  app.get(path + "/audio", async (req) => {
    const c = await readable(db, req.userId, idOf(req.params));
    if (!c.uploaded) throw missing();
    return { url: await store.read(c.object_key) };
  });
  app.patch(path, (req) =>
    db.transaction(async (tx) => {
      const change = edit.parse(req.body);
      if ("memberId" in change && change.memberId)
        await requireMember(tx, req.userId, change.memberId);
      const c = await get(tx, req.userId, idOf(req.params), true);
      if ("title" in change) c.title = change.title;
      else {
        const grouped = "speaker" in change;
        const affected = c.sentences.filter((l) =>
          grouped
            ? l.speaker === change.speaker && !l.override
            : l.id === change.sentenceId,
        );
        if (!affected.length) throw missing();
        for (const l of affected) {
          if (change.memberId !== undefined) {
            l.memberId = change.memberId;
            l.override = !grouped;
            if (l.memberId && !c.member_ids.includes(l.memberId))
              c.member_ids.push(l.memberId);
          }
          if (!grouped && change.text) {
            l.originalText ??= l.text;
            l.text = change.text;
          }
        }
        if (!grouped && (c.summary || c.status === "summarizing"))
          c.stale = true;
      }
      await tx.execute(sql`UPDATE conversations SET title=${c.title},member_ids=${JSON.stringify(c.member_ids)}::jsonb,
     sentences=${JSON.stringify(c.sentences)}::jsonb,stale=${c.stale},updated_at=now() WHERE id=${c.id}`);
      return detail(tx, await get(tx, c.owner, c.id));
    }),
  );
  app.post(path + "/retry", (req) =>
    db.transaction(async (tx) => {
      const { settingsVersion } = z
        .object({ settingsVersion: uid })
        .parse(req.body);
      const c = await get(tx, req.userId, idOf(req.params), true);
      if (!c.uploaded || ["transcribing", "summarizing"].includes(c.status))
        return detail(tx, c);
      const settings = await readSettings(tx, key, c.owner);
      if (settings.version !== settingsVersion)
        throw new Fault("CONFIG_CHANGED", "配置已更新，请重新确认", 409);
      const status = target(settings, settingsVersion, c.sentences.length > 0);
      await tx.execute(sql`UPDATE conversations SET status=${status},config=${settingsVersion},error=NULL,
     attempts=0,lease=NULL,submitted_at=CASE WHEN task IS NULL THEN NULL ELSE submitted_at END,due=${due(status)},updated_at=now() WHERE id=${c.id}`);
      return detail(tx, await get(tx, c.owner, c.id));
    }),
  );
  app.delete(path, async (req) => {
    const id = idOf(req.params);
    const c = await db.transaction(async (tx) => {
      const row = await first<{ object_key: string }>(
        tx,
        sql`UPDATE conversations SET deleted=true,lease=NULL,status='deleting',updated_at=now(),
       title='',sentences='[]',member_ids='[]',summary=NULL,summary_source=NULL,task=NULL,error=NULL,due=now()+interval '1 minute'
       WHERE owner=${req.userId} AND id=${id} RETURNING object_key`,
      );
      if (!row) throw missing();
      await tx.execute(
        sql`DELETE FROM summary_history WHERE conversation_id=${id}`,
      );
      return row;
    });
    try {
      await store.clear(c.object_key);
    } catch {
      throw new Fault("DELETING", "已停止访问，云端清理将在后台重试", 503);
    }
    await db.execute(
      sql`UPDATE conversations SET due=now()+interval '20 minutes' WHERE id=${id} AND deleted`,
    );
    return { ok: true };
  });
}
