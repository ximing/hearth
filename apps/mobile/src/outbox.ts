// Journal the recorder's URI before capture. One durable entry per conversation
// avoids races between the recorder and a previously pending upload.
import Storage from "@react-native-async-storage/async-storage";
import * as fs from "expo-file-system/legacy";
import { api, assertOwner, RequestError } from "./api";
import type { Detail, Local } from "./model";

const prefix = (user: string) => "recording/" + user + "/";
const key = (user: string, id: string) => prefix(user) + id;
const target = (id: string) => fs.documentDirectory + "hearth-" + id + ".m4a";
export async function journal(user: string, item: Local) {
  await Storage.setItem(key(user, item.id), JSON.stringify(item));
}
async function forget(user: string, item: Local) {
  await fs.deleteAsync(item.uri, { idempotent: true });
  await Storage.removeItem(key(user, item.id));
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
export async function entries(user: string, recover = false): Promise<Local[]> {
  const ids = (await Storage.getAllKeys()).filter((k) =>
    k.startsWith(prefix(user)),
  );
  if (!ids.length) return [];
  const rows = await Storage.multiGet(ids);
  const records: Local[] = [];
  for (const [, value] of rows) {
    if (!value) continue;
    const item = JSON.parse(value) as Local;
    if (recover && item.state === "recording") {
      const info = await fs.getInfoAsync(item.uri, { md5: true });
      if (
        !(await fs.getInfoAsync(target(item.id))).exists &&
        (!info.exists || info.size === 0)
      ) {
        await forget(user, item);
        continue;
      }
      records.push(await persist(user, item, true));
    } else records.push(item);
  }
  return records;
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
export function remove(user: string, id: string) {
  return serialized(id, async () => {
    assertOwner(user);
    const data = await Storage.getItem(key(user, id));
    assertOwner(user);
    if (!data) return deleteRemote(id);
    const local: Local = JSON.parse(data);
    await journal(user, { ...local, state: "deleting" });
    if (local.attempted) {
      assertOwner(user);
      await deleteRemote(id);
    }
    await forget(user, local);
  });
}
export function send(user: string, id: string, recoveredDuration?: number) {
  return serialized(id, async () => {
    const data = await Storage.getItem(key(user, id));
    if (!data) return;
    const item: Local = JSON.parse(data);
    assertOwner(user);
    if (item.state === "deleting") {
      if (item.attempted) await deleteRemote(id);
      await forget(user, item);
      return;
    }
    if (
      item.state === "recording" ||
      (item.state === "recovered" && !recoveredDuration)
    )
      return;
    const info = await fs.getInfoAsync(item.uri, { md5: true });
    if (!info.exists || !info.size)
      throw new RequestError(400, "本机录音未找到。");
    const durationMs = recoveredDuration || item.durationMs;
    await journal(user, {
      ...item,
      state: "pending",
      durationMs,
      attempted: true,
    });
    assertOwner(user);
    const result = await api<{
      conversation: Detail;
      uploadUrl: string | null;
    }>("/api/conversations", "POST", {
      id,
      title: item.title,
      startedAt: item.startedAt,
      durationMs,
      memberIds: item.memberIds,
      sizeBytes: info.size,
      md5: info.md5,
      settingsVersion: item.settingsVersion,
      // Never use the current account preference when retrying an older recording.
      spaceId: item.spaceId ?? null,
    });
    if (result.uploadUrl) {
      assertOwner(user);
      const uploaded = await fs.uploadAsync(result.uploadUrl, item.uri, {
        httpMethod: "PUT",
        uploadType: fs.FileSystemUploadType.BINARY_CONTENT,
        headers: { "Content-Type": "audio/mp4" },
      });
      if (uploaded.status < 200 || uploaded.status >= 300)
        throw new RequestError(
          uploaded.status,
          "录音仍保存在本机。上传未完成，请重试。",
        );
    }
    assertOwner(user);
    const resultDetail = result.uploadUrl
      ? await api<Detail>("/api/conversations/" + id + "/complete", "POST")
      : result.conversation;
    if (resultDetail.id !== id || resultDetail.status === "uploading")
      throw new RequestError(409, "等待云端确认。");
    await forget(user, item);
    return resultDetail;
  });
}
