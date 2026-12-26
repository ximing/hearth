import { sql, type SQL } from "drizzle-orm";
import { discardAudio } from "./account.js";
import { randomUUID } from "node:crypto";
import { Fault } from "./base.js";
import { type Db, first } from "./db.js";
import { type Storage } from "./storage.js";
import { type Conversation, due, target } from "./state.js";
import { readSettings } from "./settings.js";
import { instruction, summaryInput, parseSummary } from "./transcript.js";
import { submit, poll, chat, type ModelMetrics } from "./vendor.js";
import { createSummaryTrace } from "./trace.js";

export type AI = {
  submit: typeof submit;
  poll: typeof poll;
  chat: typeof chat;
};
const services = { submit, poll, chat };
export async function tick(
  db: Db,
  key: Buffer,
  storage: Storage,
  hours: number,
  ai: AI = services,
  traceForSummary = createSummaryTrace,
) {
  const lease = randomUUID();
  // The lease guards every update against cancellation, stale completions and parallel workers.
  const job = await first<Conversation & { prior_lease: string | null }>(
    db,
    sql`WITH next AS (
    SELECT id,lease AS prior_lease FROM conversations WHERE due<=now() ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED
  ) UPDATE conversations AS c SET lease=${lease},due=now()+interval '3 minutes'
  FROM next WHERE c.id=next.id RETURNING c.*,next.prior_lease`,
  );
  if (!job) return false;
  const current = sql`id=${job.id} AND lease=${lease} AND NOT deleted`;
  const save = async (update: SQL) =>
    db.execute(
      sql`UPDATE conversations SET ${update},lease=NULL,updated_at=now() WHERE ${current}`,
    );
  if (job.deleted) {
    await storage.clear(job.object_key);
    // A delete may race an earlier presigned upload. Sweep staging once more after expiry.
    if (Date.now() - new Date(job.updated_at).getTime() < 1200000) {
      await db.execute(
        sql`UPDATE conversations SET due=now()+interval '20 minutes',lease=NULL WHERE id=${job.id} AND lease=${lease}`,
      );
    } else {
      await db.execute(
        sql`DELETE FROM conversations WHERE id=${job.id} AND lease=${lease} AND deleted`,
      );
    }
    return true;
  }
  const speech = job.status === "transcribing";
  const trace = job.status === "summarizing" ? traceForSummary() : undefined;
  const metrics: ModelMetrics = {};
  let outcome = "MODEL_ERROR";
  try {
    const s = await readSettings(db, key, job.owner);
    if (target(s, job.config, !speech) !== job.status) {
      outcome = "SETTINGS_CHANGED";
      await save(
        sql`status=${speech ? "needs_speech" : "needs_model"},due=NULL,error='个人设置已变化，请重新确认'`,
      );
      return true;
    }
    if (speech && s.speech) {
      if (!job.task) {
        // Once submission has started, an expired lease must not submit the same audio again.
        if (job.submitted_at)
          throw new Fault(
            "UNCERTAIN",
            "上次任务状态不明，请核对听悟后台再重试",
          );
        const url = await storage.read(job.object_key, hours * 3600);
        const ready = await first(
          db,
          sql`UPDATE conversations SET submitted_at=now()
         WHERE ${current} AND EXISTS (SELECT 1 FROM settings WHERE owner=${job.owner} AND version=${job.config})
         RETURNING id`,
        );
        if (!ready) return true;
        const task = await ai.submit(
          s.speech,
          url,
          job.id,
          job.member_ids.length,
        );
        await save(sql`task=${task},due=now()+interval '5 seconds',attempts=0`);
        return true;
      }
      const lines = await ai.poll(s.speech, job.task);
      if (!lines) {
        const elapsed = Date.now() - new Date(job.submitted_at!).getTime();
        if (elapsed > 26 * 3600000)
          throw new Fault("WAIT", "处理超过 26 小时，重试可重新查询原任务");
        const wait = elapsed < 180000 ? 10 : elapsed < 3600000 ? 60 : 300;
        await save(sql`due=now()+${wait}*interval '1 second',attempts=0`);
        return true;
      }
      const status = target(s, job.config, true);
      await save(
        sql`sentences=${JSON.stringify(lines)}::jsonb,status=${status},due=${due(status)},attempts=0`,
      );
    } else if (!speech && s.route) {
      const p = s.providers.find((p) => p.id === s.route!.providerId);
      if (!p) throw new Fault("MODEL", "请重新选择模型");
      // Polling and explicit retries clear the lease. A stale summary lease may
      // mean a paid request completed before this worker could save its answer.
      if (job.prior_lease)
        throw new Fault(
          "MODEL_UNCERTAIN",
          "上次总结中断，请先核对供应商用量，再决定是否重试",
        );
      const start = performance.now();
      let summary: ReturnType<typeof parseSummary>;
      try {
        const output = await ai.chat(
          p,
          s.route.model,
          instruction,
          summaryInput(job.sentences),
          { metrics, onRequest: () => trace?.start("request") },
        );
        trace?.start("parse");
        try {
          summary = parseSummary(output, job.sentences, () =>
            trace?.start("validate"),
          );
        } catch {
          throw new Fault(
            "MODEL_FORMAT",
            "总结格式不完整，逐字稿已保留，请重试总结",
          );
        }
        outcome = summary.excerptReason ? "EXCERPTS" : "SUMMARY";
      } catch (error) {
        if (error instanceof Fault) outcome = error.code;
        throw error;
      } finally {
        // Only normalized counters and local categories, never text or service identifiers.
        console.info(
          "Hearth summary model response",
          JSON.stringify({
            ...metrics,
            traceId: trace?.id,
            outcome,
            elapsedMs: Math.round(performance.now() - start),
          }),
        );
      }
      const source = {
        providerId: p.id,
        label: p.label,
        model: s.route.model,
        settingsVersion: s.version,
      };
      trace?.start("persist");
      outcome = "PERSIST_ERROR";
      const saved = await db.transaction(async (tx) => {
        const row = await first<Conversation>(
          tx,
          sql`SELECT * FROM conversations WHERE ${current} FOR UPDATE`,
        );
        if (!row) return false;
        if (row.summary)
          await tx.execute(sql`INSERT INTO summary_history(conversation_id,source,summary)
         SELECT id,summary_source,summary FROM conversations WHERE ${current}`);
        const changed =
          summaryInput(row.sentences) !== summaryInput(job.sentences);
        await tx.execute(sql`UPDATE conversations SET status='done',error=NULL,due=NULL,lease=NULL,attempts=0,
         summary=${JSON.stringify(summary)}::jsonb,summary_source=${JSON.stringify(source)}::jsonb,
         stale=${changed},updated_at=now() WHERE ${current}`);
        return true;
      });
      outcome = !saved
        ? "LEASE_LOST"
        : summary.excerptReason
          ? "EXCERPTS"
          : "SUMMARY";
    }
  } catch (e) {
    if (e instanceof Fault && outcome !== "PERSIST_ERROR") outcome = e.code;
    if (speech && job.task && !(e instanceof Fault) && job.attempts < 5) {
      await save(
        sql`attempts=attempts+1,due=now()+${15 * 2 ** job.attempts}*interval '1 second'`,
      );
    } else {
      const clear =
        e instanceof Fault && ["TRANSCRIPTION", "NO_VOICE"].includes(e.code);
      const msg =
        e instanceof Fault
          ? e.message
          : speech
            ? job.task
              ? "查询任务失败，重试将继续查询"
              : "提交状态不明，请核对听悟后台再重试"
            : "总结未完成，请检查模型设置后重试";
      await save(
        sql`status='failed',due=NULL,error=${msg},task=${clear ? null : job.task}`,
      );
    }
  } finally {
    trace?.finish(outcome, metrics);
  }
  return true;
}

export function run(db: Db, key: Buffer, storage: Storage, hours: number) {
  let stopped = false,
    handle: NodeJS.Timeout,
    lastSweep = 0,
    active: Promise<void> | undefined;
  async function loop() {
    let wait = 2000;
    try {
      if (Date.now() - lastSweep > 3600000) {
        await db.execute(sql`DELETE FROM auth_codes WHERE expires<now()`);
        await db.execute(sql`DELETE FROM sessions WHERE expires<now()`);
        // Retire an abandoned staging object after a month. Local journals still hold the media.
        await db.execute(sql`UPDATE conversations SET deleted=true,due=now(),status='deleting',updated_at=now()
        WHERE status='uploading' AND updated_at<now()-interval '30 days' AND NOT deleted`);
        lastSweep = Date.now();
      }
      // Object storage failures must not starve transcription or summaries.
      try {
        if (await discardAudio(db, storage)) wait = 100;
      } catch {
        console.warn("Audio cleanup deferred");
      }
      if (await tick(db, key, storage, hours)) wait = 100;
    } catch {
      console.warn("Background processing deferred");
      wait = 5000;
    }
    if (!stopped)
      handle = setTimeout(() => {
        active = loop();
      }, wait);
  }
  active = loop();
  return async () => {
    stopped = true;
    clearTimeout(handle);
    await active;
  };
}
