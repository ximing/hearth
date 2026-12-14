import { sql } from "drizzle-orm";
import { type Conn, first, rows } from "./db.js";
import {
  render,
  type Sentence,
  type Summary,
  type Member,
} from "./transcript.js";
import { missing } from "./base.js";
import type { State } from "./settings.js";

export type Conversation = {
  id: string;
  owner: string;
  owner_name: string;
  space_id: string | null;
  space_name: string | null;
  title: string;
  started_at: Date;
  duration_ms: number;
  member_ids: string[];
  size_bytes: number;
  md5: string | null;
  object_key: string;
  uploaded: boolean;
  status: string;
  config: string | null;
  error: string | null;
  updated_at: Date;
  stale: boolean;
  sentences: Sentence[];
  summary: Summary | null;
  lease: string | null;
  task: string | null;
  attempts: number;
  submitted_at: Date | null;
  deleted: boolean;
};
export function listMembers(db: Conn, user: string) {
  return rows<Member>(
    db,
    sql`select id,name,avatar,color,photo_id AS "photoId" from members where owner=${user} order by created`,
  );
}
export async function get(db: Conn, user: string, id: string, locked = false) {
  const c = await first<Conversation>(
    db,
    sql`SELECT c.*,a.name AS owner_name,s.name AS space_name FROM conversations c JOIN accounts a ON c.owner=a.id LEFT JOIN spaces s ON c.space_id=s.id
    WHERE c.owner=${user} AND c.id=${id} AND NOT c.deleted ${locked ? sql`FOR UPDATE OF c` : sql.empty()}`,
  );
  if (!c) throw missing();
  return c;
}
// Mutations always use get(), whose SQL is owner-only. Sharing is opt-in on reads.
export function visibleTo(user: string, includeShared: boolean) {
  if (!includeShared) return sql`c.owner=${user}`;
  return sql`(c.owner=${user} OR (c.uploaded AND c.space_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM space_members viewer JOIN space_members author USING(space_id)
    WHERE viewer.space_id=c.space_id AND viewer.account_id=${user} AND author.account_id=c.owner
  )))`;
}
export async function readable(db: Conn, user: string, id: string) {
  const c = await first<Conversation>(
    db,
    sql`SELECT c.*,a.name AS owner_name,s.name AS space_name FROM conversations c
      JOIN accounts a ON a.id=c.owner LEFT JOIN spaces s ON c.space_id=s.id
      WHERE c.id=${id} AND NOT c.deleted AND ${visibleTo(user, true)}`,
  );
  if (!c) throw missing();
  return c;
}
export function item(c: Conversation, viewer: string = c.owner) {
  const readOnly = c.owner !== viewer;
  return {
    id: c.id,
    title: c.title,
    startedAt: new Date(c.started_at).toISOString(),
    durationMs: c.duration_ms,
    memberIds: readOnly ? [] : c.member_ids,
    spaceId: c.space_id ?? null,
    spaceName: c.space_id ? c.space_name : null,
    readOnly,
    ownerName: c.owner_name,
    status: c.status,
    error: readOnly ? null : c.error,
    updatedAt: new Date(c.updated_at).toISOString(),
    stale: c.stale,
  };
}
export async function detail(
  db: Conn,
  c: Conversation,
  viewer: string = c.owner,
) {
  const header = item(c, viewer);
  // Only resolve names of people associated with actual utterances. No profile or photo
  // references may be serialized to a partner. Keep this projection explicit as fields evolve.
  const ids = Array.from(
    new Set(c.sentences.flatMap((l) => (l.memberId ? [l.memberId] : []))),
  );
  const people = ids.length
    ? await rows<Pick<Member, "id" | "name">>(
        db,
        sql`SELECT id,name FROM members
    WHERE owner=${c.owner} AND id IN ${ids}`,
      )
    : [];
  const names = new Map(people.map((p) => [p.id, p.name]));
  return {
    ...header,
    sentences: c.sentences.map((l) => ({
      id: l.id,
      startMs: l.startMs,
      endMs: l.endMs,
      speaker: l.speaker,
      text: l.text,
      memberId: header.readOnly ? null : l.memberId,
      speakerName: l.memberId ? (names.get(l.memberId) ?? null) : null,
    })),
    reviewMode: c.summary?.excerptReason
      ? "excerpts"
      : c.summary
        ? "summary"
        : null,
    summary: render(c.summary, c.sentences, people),
  };
}
export function target(
  s: State & { version: string },
  version: string | null,
  summary: boolean,
) {
  if (summary)
    return s.version === version && s.route ? "summarizing" : "needs_model";
  return s.version === version && s.speech ? "transcribing" : "needs_speech";
}
export function due(status: string) {
  return status === "transcribing" || status === "summarizing"
    ? sql`now()`
    : sql`NULL`;
}
