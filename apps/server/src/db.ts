import { drizzle } from "drizzle-orm/node-postgres";
import { sql, type SQL } from "drizzle-orm";
import pg from "pg";

export type Db = Pick<ReturnType<typeof drizzle>, "execute" | "transaction">;
export type Conn = Pick<Db, "execute">;
export function connect(url: string) {
  const pool = new pg.Pool({
    connectionString: url,
    max: 8,
    connectionTimeoutMillis: 7000,
  });
  pool.on("error", () => console.warn("PostgreSQL idle connection closed"));
  return { pool, db: drizzle(pool) };
}
export async function rows<T>(db: Conn, query: SQL): Promise<T[]> {
  return (await db.execute(query)).rows as T[];
}
export async function first<T>(db: Conn, query: SQL) {
  return (await rows<T>(db, query))[0] as T | undefined;
}
export async function migrate(db: Db) {
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(6491083)`);
    for (const statement of schema
      .split(";")
      .map((x) => x.trim())
      .filter(Boolean))
      await tx.execute(sql.raw(statement));
  });
}
const schema = `
CREATE TABLE IF NOT EXISTS accounts (
 id uuid primary key default gen_random_uuid(),
 issuer text not null, subject text not null, name text not null, unique(issuer,subject)
);
CREATE TABLE IF NOT EXISTS auth_codes (
 digest text primary key,challenge text not null,verifier text,nonce text,
 owner uuid references accounts on delete cascade, expires timestamptz not null
);
CREATE TABLE IF NOT EXISTS sessions (
 digest text primary key,owner uuid not null references accounts on delete cascade,expires timestamptz not null
);
CREATE TABLE IF NOT EXISTS settings (
 owner uuid primary key references accounts on delete cascade,version uuid not null,encrypted text not null
);
CREATE TABLE IF NOT EXISTS members (
 id uuid primary key default gen_random_uuid(),owner uuid not null references accounts on delete cascade,
 name text not null,avatar text not null,color text not null,created timestamptz not null default now()
);
CREATE INDEX IF NOT EXISTS member_accounts ON members(owner,created);
CREATE TABLE IF NOT EXISTS conversations (
 id uuid primary key,owner uuid not null references accounts,
 title text not null,started_at timestamptz not null,duration_ms int not null,
 member_ids jsonb not null,object_key text unique not null,size_bytes int not null,
 uploaded boolean not null default false,deleted boolean not null default false,status text not null,error text,
 sentences jsonb not null default '[]',summary jsonb,summary_source jsonb,stale boolean not null default false,
 task text,config uuid,lease uuid,due timestamptz,attempts int not null default 0,
 created timestamptz not null default now(),updated_at timestamptz not null default now()
);
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS md5 text;
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS submitted_at timestamptz;
CREATE INDEX IF NOT EXISTS conversation_history ON conversations(owner,started_at DESC);
CREATE INDEX IF NOT EXISTS processing ON conversations(due) WHERE due IS NOT NULL;
CREATE TABLE IF NOT EXISTS summary_history (
 conversation_id uuid references conversations on delete cascade,
 created timestamptz not null default now(),source jsonb not null,summary jsonb not null
);
`;
