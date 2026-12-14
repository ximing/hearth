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
    sql`select id,name,avatar,color from members where owner=${user} order by created`,
  );
}
export async function get(db: Conn, user: string, id: string, locked = false) {
  const c = await first<Conversation>(
    db,
    sql`SELECT * FROM conversations WHERE owner=${user} AND id=${id}
    AND NOT deleted ${locked ? sql`FOR UPDATE` : sql.empty()}`,
  );
  if (!c) throw missing();
  return c;
}
export function item(c: Conversation) {
  return {
    id: c.id,
    title: c.title,
    startedAt: new Date(c.started_at).toISOString(),
    durationMs: c.duration_ms,
    memberIds: c.member_ids,
    status: c.status,
    error: c.error,
    updatedAt: new Date(c.updated_at).toISOString(),
    stale: c.stale,
  };
}
export async function detail(db: Conn, c: Conversation) {
  return {
    ...item(c),
    sentences: c.sentences.map(({ override, originalText, ...line }) => line),
    summary: render(c.summary, c.sentences, await listMembers(db, c.owner)),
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
