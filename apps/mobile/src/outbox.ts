// Native recordings are indexed by the durable manifest. AsyncStorage remains
// the source of truth for older M4A recordings and other platforms.
import Storage from "@react-native-async-storage/async-storage";
import * as fs from "expo-file-system/legacy";
import { recorder } from "../modules/hearth-recorder";
import { api, assertOwner, RequestError } from "./api";
import type { Detail, Local } from "./model";

export type Transfer =
  | { stage: "export"; fraction: number }
  | { stage: "upload" | "confirm" | "checking" }
  | { stage: "error"; message: string; manual: boolean };
type Progress = (state: Transfer) => void;
export function exportBusy(jobs: Record<string, Transfer | undefined>) {
  return Object.values(jobs).some(
    (t) => t?.stage === "export" || t?.stage === "checking",
  );
}

const prefix = (user: string) => "recording/" + user + "/";
const key = (user: string, id: string) => prefix(user) + id;
// Native and legacy recordings share the same write-ahead upload receipt.
// "initial" is the only phase where a failed first creation can be retried
// without proof that the cloud record still exists.
const receipt = (user: string, id: string) =>
  "upload-receipt/" + user + "/" + id;
type Phase =
  | "initial"
  | "issued"
  | "confirming"
  | "held"
  | "private-issued"
  | "private-confirming";
async function mark(user: string, id: string, phase: Phase) {
  assertOwner(user);
  try {
    await Storage.setItem(receipt(user, id), phase);
  } catch {
    throw new RequestError(422, "无法保存本机同步进度，请检查剩余空间后重试。");
  }
  assertOwner(user);
}
const target = (id: string) => fs.documentDirectory + "hearth-" + id + ".m4a";
export async function journal(user: string, item: Local) {
  await Storage.setItem(key(user, item.id), JSON.stringify(item));
}
export function recordingError(e: unknown, fallback: string) {
  if (e instanceof RequestError) return e.message;
  // Native errors use short Chinese descriptions. Don't surface internal paths.
  const text = e instanceof Error ? e.message.split("\n").at(-1)?.trim() : "";
  return text && /[\u4e00-\u9fff]/.test(text) && !/[\\/]/.test(text)
    ? text.slice(0, 140)
    : fallback;
}
async function forget(user: string, item: Local) {
  assertOwner(user);
  if (item.native) {
    await recorder.discard(user, item.id);
  } else {
    await fs.deleteAsync(item.uri, { idempotent: true });
    await Storage.removeItem(key(user, item.id));
  }
  // Clear the receipt only after durable local cleanup, never before.
  await Storage.removeItem(receipt(user, item.id)).catch(() => {});
}
export async function persist(user: string, item: Local, interrupted = false) {
  let uri = item.uri;
  const dest = target(item.id);
  if ((await fs.getInfoAsync(dest)).exists) uri = dest;
  else if (uri !== dest) {
    try {
      await fs.moveAsync({ from: uri, to: dest });
      uri = dest;
    } catch {
      /* Keep the journal pointing to the original until the next retry. */
    }
  }
  const stored: Local = {
    ...item,
    uri,
    state: interrupted ? "recovered" : "pending",
  };
  await journal(user, stored);
  return stored;
}

async function get(user: string, id: string): Promise<Local | null> {
  assertOwner(user);
  const row = recorder.available ? await recorder.get(user, id) : null;
  assertOwner(user);
  if (row) return row;
  const data = await Storage.getItem(key(user, id));
  assertOwner(user);
  if (!data) return null;
  const item = JSON.parse(data) as Local;
  if (item.id !== id || item.native)
    throw new RequestError(409, "本机索引不一致，请重新检查。");
  return item;
}
export async function entries(user: string, recover = false): Promise<Local[]> {
  assertOwner(user);
  const found = recorder.available ? await recorder.list(user) : [];
  assertOwner(user);
  const records = new Map<string, Local>(found.map((item) => [item.id, item]));
  const ids = (await Storage.getAllKeys()).filter((k) =>
    k.startsWith(prefix(user)),
  );
  const rows = ids.length ? await Storage.multiGet(ids) : [];
  for (const [storageKey, value] of rows) {
    if (!value) continue;
    assertOwner(user);
    let item: Local;
    try {
      item = JSON.parse(value);
    } catch {
      continue;
    }
    if (
      !item?.id ||
      key(user, item.id) !== storageKey ||
      item.native ||
      records.has(item.id)
    )
      continue;
    if (recover && item.state === "recording") {
      // An undecodable or empty legacy file is kept until its owner discards it.
      item = await persist(user, item, true);
    }
    records.set(item.id, item);
  }
  const pending = [...records.values()].filter(
    (item) => item.attempted && item.state !== "deleting",
  );
  if (pending.length) {
    const receipts = new Map(
      await Storage.multiGet(pending.map((item) => receipt(user, item.id))),
    );
    for (const item of pending) {
      const receiptPhase = receipts.get(receipt(user, item.id));
      if (receiptPhase === "held" || receiptPhase?.startsWith("private-")) {
        records.set(item.id, {
          ...item,
          state: receiptPhase === "held" ? "recovered" : item.state,
          cloudMissing: receiptPhase === "held",
          spaceId: null,
          spaceName: null,
          partnerName: null,
        });
      }
    }
  }
  assertOwner(user);
  return [...records.values()].sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
}

const locks = new Map<string, Promise<unknown>>();
function serialized<T>(id: string, work: () => Promise<T>): Promise<T> {
  const job = (locks.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
  locks.set(id, job);
  const unlock = () => {
    if (locks.get(id) === job) locks.delete(id);
  };
  job.then(unlock, unlock);
  return job;
}
async function deleteRemote(id: string) {
  try {
    await api("/api/conversations/" + id, "DELETE");
  } catch (e) {
    if (!(e instanceof RequestError && e.status === 404)) throw e;
  }
}
async function finishDeletion(user: string, item: Local) {
  assertOwner(user);
  if (item.attempted) await deleteRemote(item.id);
  await forget(user, item);
}
export function remove(user: string, id: string) {
  return serialized(key(user, id), async () => {
    const item = await get(user, id);
    assertOwner(user);
    if (!item) return deleteRemote(id);
    if (item.native) await recorder.markDeleting(user, id);
    else await journal(user, { ...item, state: "deleting" });
    await finishDeletion(user, item);
  });
}

async function prepare(
  user: string,
  item: Local,
  recoveredDuration: number | undefined,
  report: Progress,
) {
  let ready: Local;
  if (item.native) {
    if (item.gap || !item.durationMs)
      throw new RequestError(422, "原声有缺口或无完整片段，请保留本机文件。");
    report({ stage: "export", fraction: 0 });
    try {
      ready = await recorder.prepare(user, item.id, (fraction) =>
        report({
          stage: "export",
          fraction: Math.max(0, Math.min(1, fraction)),
        }),
      );
    } catch (e) {
      throw new RequestError(
        422,
        recordingError(e, "原声仍在本机，请检查可用空间后重试导出。"),
      );
    }
    assertOwner(user);
    if (
      ready.id !== item.id ||
      ready.gap ||
      ready.state === "deleting" ||
      (ready.state === "recovered" && item.state !== "recovered") ||
      !ready.uri ||
      !ready.durationMs ||
      !ready.md5 ||
      !ready.sizeBytes
    ) {
      throw new RequestError(422, "未能核验本机导出的录音，原声已保留。");
    }
    if (
      item.attempted &&
      (ready.md5 !== item.md5 || ready.sizeBytes !== item.sizeBytes)
    ) {
      throw new RequestError(
        422,
        "本机录音与首次上传不一致，已保留原声并停止补传。",
      );
    }
    // Persist the exact file identity before the first request. Native code
    // checks frozen bytes again on every prepare, including after a restart.
    if (!item.attempted) {
      try {
        await recorder.freeze(user, item.id, ready.md5, ready.sizeBytes);
      } catch (e) {
        throw new RequestError(
          422,
          recordingError(e, "本机确认失败，请检查可用空间后重试。"),
        );
      }
    }
  } else {
    const info = await fs.getInfoAsync(item.uri, { md5: true });
    assertOwner(user);
    if (!info.exists || !info.size || !info.md5)
      throw new RequestError(422, "无法读取本机原声，文件已保留。");
    if (
      item.attempted &&
      item.md5 &&
      (info.md5 !== item.md5 || info.size !== item.sizeBytes)
    )
      throw new RequestError(422, "原声文件已变化，已停止自动补传。");
    ready = {
      ...item,
      state: "pending",
      attempted: true,
      durationMs: recoveredDuration || item.durationMs,
      md5: info.md5,
      sizeBytes: info.size,
    };
    await journal(user, ready);
  }
  return ready;
}

export function send(
  user: string,
  id: string,
  recoveredDuration?: number,
  report: Progress = () => {},
  restorePrivate = false,
) {
  return serialized(key(user, id), async () => {
    const item = await get(user, id);
    if (!item) return;
    assertOwner(user);
    if (item.state === "deleting") {
      await finishDeletion(user, item);
      return;
    }
    if (
      item.state === "recording" ||
      (item.state === "recovered" && !recoveredDuration)
    )
      return;
    const phase = await Storage.getItem(receipt(user, id));
    assertOwner(user);
    // A pull-to-refresh, account change, or stale queued retry cannot consent.
    if (phase === "held" && !(restorePrivate && recoveredDuration)) return;
    const privateOnly = restorePrivate || !!phase?.startsWith("private-");
    const ready = await prepare(user, item, recoveredDuration, report);
    assertOwner(user);
    const path = "/api/conversations/" + id;
    async function complete() {
      await mark(user, id, privateOnly ? "private-confirming" : "confirming");
      report({ stage: "confirm" });
      try {
        return await api<Detail>(path + "/complete", "POST");
      } catch (e) {
        // The staging object may have failed verification. Refresh the PUT
        // only after rechecking that this UUID is still live and uploading.
        if (e instanceof RequestError && (e.status === 409 || e.status >= 500))
          await mark(user, id, privateOnly ? "private-issued" : "issued");
        throw e;
      }
    }
    const sync = async (): Promise<Detail> => {
      const fresh = !item.attempted || phase === "initial";
      if (!fresh) {
        report({ stage: "confirm" });
        let prior: Detail | null;
        try {
          prior = await api<Detail>(path);
        } catch (e) {
          if (!(
            phase === "held" &&
            restorePrivate &&
            e instanceof RequestError &&
            e.status === 404
          ))
            throw e;
          prior = null;
        }
        assertOwner(user);
        if (prior) {
          if (prior.id !== id || prior.readOnly || !prior.status)
            throw new RequestError(
              422,
              "云端会话归属不匹配，已停止补传并保留本机原声。",
            );
          if (prior.status !== "uploading") return prior;
          if (prior.spaceId && (prior.spaceId !== item.spaceId || privateOnly))
            throw new RequestError(
              422,
              "云端空间已变化，已停止补传并保留本机原声。",
            );
          if (phase === "confirming" || phase === "private-confirming")
            return complete();
        }
      } else await mark(user, id, "initial");
      assertOwner(user);
      report({ stage: "upload" });
      const result = await api<{
        conversation: Detail;
        uploadUrl: string | null;
      }>("/api/conversations", "POST", {
        id,
        title: item.title,
        startedAt: item.startedAt,
        durationMs: ready.durationMs,
        memberIds: item.memberIds,
        sizeBytes: ready.sizeBytes,
        md5: ready.md5,
        settingsVersion: item.settingsVersion,
        // A retry can renew a URL, but must never recreate an old share.
        // The server keeps the original ownership of an existing UUID.
        spaceId: fresh && !privateOnly ? (item.spaceId ?? null) : null,
      });
      if (
        result.conversation.id !== id ||
        result.conversation.readOnly ||
        (result.uploadUrl &&
          result.conversation.spaceId &&
          (privateOnly || result.conversation.spaceId !== item.spaceId))
      )
        throw new RequestError(422, "云端会话未匹配，已保留原声。");
      await mark(user, id, privateOnly ? "private-issued" : "issued");
      if (!result.uploadUrl) return result.conversation;
      const uploaded = await fs.uploadAsync(result.uploadUrl, ready.uri, {
        httpMethod: "PUT",
        uploadType: fs.FileSystemUploadType.BINARY_CONTENT,
        headers: { "Content-Type": "audio/mp4" },
      });
      if (uploaded.status < 200 || uploaded.status >= 300)
        throw new RequestError(502, "录音仍保存在本机。上传未完成，请重试。");
      return complete();
    };
    let resultDetail: Detail;
    try {
      resultDetail = await sync();
    } catch (e) {
      if (!(e instanceof RequestError && e.status === 404)) throw e;
      await mark(user, id, "held");
      throw new RequestError(
        422,
        restorePrivate
          ? "云端仍在清理旧记录，请稍后再确认上传。"
          : "找不到原会话，可能已在其他设备删除。已停止自动上传并保留本机原声。",
      );
    }
    if (
      resultDetail.id !== id ||
      resultDetail.readOnly ||
      !resultDetail.status ||
      resultDetail.status === "uploading"
    )
      throw new RequestError(409, "等待云端确认。");
    await forget(user, item);
    return resultDetail;
  });
}
