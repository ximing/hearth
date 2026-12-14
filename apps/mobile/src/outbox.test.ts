import { beforeEach, describe, it, expect, vi } from "vitest";
import { entries, journal, persist, remove, send, exportBusy } from "./outbox";
import type { Local } from "./model";
import { RequestError } from "./api";
const h = vi.hoisted(() => ({
  files: new Set<string>(),
  store: new Map<string, string>(),
  api: vi.fn(),
  upload: vi.fn(),
  owner: "me",
  recorder: {
    available: false,
    list: vi.fn(),
    get: vi.fn(),
    prepare: vi.fn(),
    freeze: vi.fn(),
    discard: vi.fn(),
    markDeleting: vi.fn(),
  },
}));
vi.mock("../modules/hearth-recorder", () => ({ recorder: h.recorder }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    setItem: async (k: string, v: string) => h.store.set(k, v),
    getItem: async (k: string) => h.store.get(k),
    removeItem: async (k: string) => h.store.delete(k),
    getAllKeys: async () => Array.from(h.store.keys()),
    multiGet: async (keys: string[]) => keys.map((k) => [k, h.store.get(k)]),
  },
}));
vi.mock("expo-file-system/legacy", () => ({
  documentDirectory: "file:///docs/",
  getInfoAsync: async (uri: string) => ({
    exists: h.files.has(uri),
    size: 1234,
    md5: "checksum",
  }),
  moveAsync: async ({ from, to }: { from: string; to: string }) => {
    h.files.delete(from);
    h.files.add(to);
  },
  deleteAsync: async (uri: string) => h.files.delete(uri),
  uploadAsync: h.upload,
  FileSystemUploadType: { BINARY_CONTENT: 0 },
}));
vi.mock("./api", () => ({
  RequestError: class extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
  assertOwner: (id: string) => {
    if (id !== h.owner) throw Error("owner");
  },
  api: h.api,
}));
const row: Local = {
  id: "conversation",
  state: "recording",
  settingsVersion: "1",
  uri: "file:///cache/source.m4a",
  title: "围炉",
  memberIds: [],
  durationMs: 1400,
  startedAt: new Date().toISOString(),
};
const final = { id: row.id, status: "transcribing" };
const created = {
  conversation: { id: row.id, status: "uploading" },
  uploadUrl: "https://storage.example.test/file",
};
beforeEach(() => {
  h.store.clear();
  h.files.clear();
  h.recorder.available = false;
  h.files.add(row.uri);
  h.owner = "me";
  h.api.mockReset();
  h.upload.mockReset().mockResolvedValue({ status: 200 });
});
describe("durable voice queue", () => {
  it("serializes duplicate completions and sends the local checksum", async () => {
    await persist("me", row);
    h.api.mockResolvedValueOnce(created).mockResolvedValueOnce(final);
    await Promise.all([send("me", row.id), send("me", row.id)]);
    expect(h.api).toHaveBeenCalledTimes(2);
    expect(h.api.mock.calls[0][2]).toMatchObject({
      id: row.id,
      md5: "checksum",
      sizeBytes: 1234,
      spaceId: null,
    });
    expect(h.upload).toHaveBeenCalledOnce();
    expect(h.files.size).toBe(0);
    expect(h.store.size).toBe(0);
  });
  it("retains the original on a lost confirmation and retries with the same ID", async () => {
    const local = await persist("me", row);
    h.api
      .mockResolvedValueOnce(created)
      .mockRejectedValueOnce(Error("connection lost"));
    await expect(send("me", row.id)).rejects.toThrow("connection lost");
    expect(h.files.has(local.uri)).toBe(true);
    h.api.mockResolvedValueOnce(final);
    await send("me", row.id);
    expect(h.api.mock.calls[2]).toEqual(["/api/conversations/" + row.id]);
    expect(h.upload).toHaveBeenCalledOnce();
    expect(h.files.size).toBe(0);
  });
  it("keeps a manual private restoration private across an interrupted PUT on the legacy queue", async () => {
    await persist("me", { ...row, attempted: true, spaceId: "old" });
    const missing = new RequestError(404, "missing");
    h.api.mockRejectedValueOnce(missing);
    await expect(send("me", row.id)).rejects.toThrow("已停止自动上传");
    h.api.mockRejectedValueOnce(missing).mockResolvedValueOnce(created);
    h.upload.mockResolvedValueOnce({ status: 403 });
    await expect(
      send("me", row.id, row.durationMs, undefined, true),
    ).rejects.toThrow("未完成");
    expect((await entries("me", true))[0]).toMatchObject({
      state: "pending",
      spaceId: null,
    });
    h.api
      .mockResolvedValueOnce(created.conversation)
      .mockResolvedValueOnce(created)
      .mockResolvedValueOnce(final);
    await send("me", row.id);
    expect(
      h.api.mock.calls
        .filter((call) => call[0] === "/api/conversations")
        .map((call) => call[2].spaceId),
    ).toEqual([null, null]);
    expect(h.store.size).toBe(0);
  });
  it("retries against the captured space, falling back to private after revocation", async () => {
    await persist("me", { ...row, spaceId: "first", spaceName: "旧空间" });
    h.api.mockRejectedValueOnce(Error("offline"));
    await expect(send("me", row.id)).rejects.toThrow("offline");
    h.store.set("selected-space/me", "other");
    h.api
      .mockResolvedValueOnce(created)
      .mockResolvedValueOnce({ ...final, spaceId: null });
    expect((await send("me", row.id))?.spaceId).toBeNull();
    expect(h.api.mock.calls.slice(0, 2).map((call) => call[2].spaceId)).toEqual(
      ["first", "first"],
    );
    expect(await entries("me")).toEqual([]);
    expect(h.files.size).toBe(0);
  });
  it("requires manual review of an interrupted recording", async () => {
    await journal("me", row);
    const [found] = await entries("me", true);
    expect(found.state).toBe("recovered");
    expect(found.uri.startsWith("file:///docs/")).toBe(true);
    await send("me", row.id);
    expect(h.api).not.toHaveBeenCalled();
    await remove("me", row.id);
    expect(h.files.size).toBe(0);
  });
  it("prevents another user from discovering or uploading the queued file", async () => {
    await persist("me", row);
    h.owner = "family";
    expect(await entries("family")).toEqual([]);
    await expect(send("me", row.id)).rejects.toThrow("owner");
    expect(h.api).not.toHaveBeenCalled();
    expect(h.files.size).toBe(1);
  });
  it("retries deletion only, never uploads again after a removal request", async () => {
    await persist("me", row);
    h.api.mockRejectedValue(Error("offline"));
    await expect(send("me", row.id)).rejects.toThrow("offline");
    await expect(remove("me", row.id)).rejects.toThrow("offline");
    expect((await entries("me"))[0].state).toBe("deleting");
    h.api.mockResolvedValue({ ok: true });
    await send("me", row.id);
    expect(h.api).toHaveBeenLastCalledWith(
      "/api/conversations/conversation",
      "DELETE",
    );
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.files.size).toBe(0);
  });
});

describe("native manifest and upload lifecycle", () => {
  const native: Local = {
    ...row,
    id: "native",
    state: "recovered",
    native: true,
    uri: "",
    parts: 1,
    durationMs: 10250,
    spaceId: "space-a",
    spaceName: "家",
    attempted: false,
  };
  const encoded = {
    uri: "file:///vault/final.m4a",
    md5: "a".repeat(32),
    sizeBytes: 4532,
  };
  const posted = {
    ...created,
    conversation: { ...created.conversation, id: native.id },
  };
  const complete = { ...final, id: native.id };
  let current: Local | null;
  beforeEach(() => {
    current = { ...native };
    const r = h.recorder;
    r.available = true;
    r.list
      .mockReset()
      .mockImplementation(async () => (current ? [current] : []));
    r.get
      .mockReset()
      .mockImplementation(async (_: string, id: string) =>
        id === current?.id ? current : null,
      );
    r.prepare
      .mockReset()
      .mockImplementation(
        async (_: string, id: string, progress: (fraction: number) => void) => {
          progress(0.5);
          return { ...current, ...encoded };
        },
      );
    r.freeze.mockReset().mockImplementation(async () => {
      current = { ...current!, ...encoded, state: "pending", attempted: true };
    });
    r.markDeleting.mockReset().mockImplementation(async () => {
      current = { ...current!, state: "deleting" };
    });
    r.discard.mockReset().mockImplementation(async () => {
      current = null;
    });
  });
  it("finds an unindexed native recovery alongside an old file without uploading either", async () => {
    await journal("me", row);
    const rows = await entries("me", true);
    expect(rows.map((r) => r.state)).toEqual(["recovered", "recovered"]);
    expect(rows.find((x) => x.id === native.id)).toMatchObject({
      durationMs: 10250,
      spaceId: "space-a",
    });
    await send("me", native.id);
    expect(h.api).not.toHaveBeenCalled();
    expect(h.recorder.prepare).not.toHaveBeenCalled();
    expect(h.recorder.discard).not.toHaveBeenCalled();
  });
  it("exports once, freezes before creating and only discards after verified completion", async () => {
    const trace = vi.fn();
    h.api.mockResolvedValueOnce(posted).mockResolvedValueOnce(complete);
    await Promise.all([
      send("me", native.id, 999, trace),
      send("me", native.id, 999),
    ]);
    expect(h.recorder.prepare).toHaveBeenCalledOnce();
    expect(h.recorder.freeze).toHaveBeenCalledWith(
      "me",
      native.id,
      encoded.md5,
      encoded.sizeBytes,
    );
    expect(h.recorder.freeze.mock.invocationCallOrder[0]).toBeLessThan(
      h.api.mock.invocationCallOrder[0],
    );
    expect(h.api.mock.calls[0][2]).toMatchObject({
      id: native.id,
      spaceId: "space-a",
      durationMs: 10250,
      md5: encoded.md5,
    });
    expect(h.upload).toHaveBeenCalledWith(
      posted.uploadUrl,
      encoded.uri,
      expect.objectContaining({ headers: { "Content-Type": "audio/mp4" } }),
    );
    expect(h.recorder.discard.mock.invocationCallOrder[0]).toBeGreaterThan(
      h.api.mock.invocationCallOrder[1],
    );
    expect(trace).toHaveBeenCalledWith({ stage: "export", fraction: 0.5 });
    expect(await entries("me")).toEqual([]);
  });
  it("keeps a recovery private after a failed export or failed freeze", async () => {
    h.recorder.prepare.mockRejectedValueOnce(Error("存储空间不足"));
    await expect(send("me", native.id, 1)).rejects.toThrow("存储空间不足");
    h.recorder.freeze.mockRejectedValueOnce(Error("无法保存"));
    await expect(send("me", native.id, 1)).rejects.toThrow("无法保存");
    expect(h.api).not.toHaveBeenCalled();
    expect(current?.state).toBe("recovered");
    expect(h.recorder.discard).not.toHaveBeenCalled();
  });
  it("does not export gaps or empty recoveries", async () => {
    current = { ...native, gap: true, parts: 2 };
    await expect(send("me", native.id, 1)).rejects.toThrow("缺口");
    current = { ...native, durationMs: 0 };
    await expect(send("me", native.id, 1)).rejects.toThrow("缺口");
    expect(h.recorder.prepare).not.toHaveBeenCalled();
    expect(h.recorder.discard).not.toHaveBeenCalled();
  });
  it("checks frozen bytes and reuses the existing UUID after a lost completion", async () => {
    current = { ...native, state: "pending" };
    h.api.mockResolvedValueOnce(posted).mockRejectedValueOnce(Error("lost"));
    await expect(send("me", native.id)).rejects.toThrow("lost");
    expect(h.recorder.discard).not.toHaveBeenCalled();
    h.recorder.prepare.mockResolvedValueOnce({
      ...current,
      ...encoded,
      md5: "b".repeat(32),
    });
    await expect(send("me", native.id)).rejects.toThrow("不一致");
    expect(h.api).toHaveBeenCalledTimes(2);
    h.api.mockResolvedValueOnce(complete);
    await send("me", native.id);
    expect(h.api.mock.calls[2]).toEqual(["/api/conversations/" + native.id]);
    expect(h.recorder.freeze).toHaveBeenCalledOnce();
    expect(h.upload).toHaveBeenCalledOnce();
    expect(current).toBeNull();
  });
  it("never touches the old queue after an account switch during export", async () => {
    h.recorder.prepare.mockImplementationOnce(async () => {
      h.owner = "other";
      return { ...current, ...encoded };
    });
    await expect(send("me", native.id, 1)).rejects.toThrow("owner");
    await expect(entries("me", true)).rejects.toThrow("owner");
    await expect(remove("me", native.id)).rejects.toThrow("owner");
    expect(h.recorder.freeze).not.toHaveBeenCalled();
    expect(h.recorder.list).not.toHaveBeenCalled();
    expect(h.recorder.discard).not.toHaveBeenCalled();
    expect(h.api).not.toHaveBeenCalled();
  });
  it("marks offline deletes before network access and never resurrects the upload", async () => {
    current = { ...native, ...encoded, state: "pending", attempted: true };
    h.api.mockRejectedValueOnce(Error("offline"));
    await expect(remove("me", native.id)).rejects.toThrow("offline");
    expect(current?.state).toBe("deleting");
    expect(h.recorder.discard).not.toHaveBeenCalled();
    h.api.mockResolvedValueOnce({ ok: true });
    await send("me", native.id);
    expect(h.api.mock.calls.map((c) => c[1])).toEqual(["DELETE", "DELETE"]);
    expect(h.recorder.prepare).not.toHaveBeenCalled();
    expect(current).toBeNull();
  });
  it("allows deleting a zero-sample recovery without first exporting it", async () => {
    current = { ...native, durationMs: 0, parts: 0 };
    await remove("me", native.id);
    expect(h.recorder.markDeleting).toHaveBeenCalledOnce();
    expect(h.recorder.discard).toHaveBeenCalledOnce();
    expect(h.api).not.toHaveBeenCalled();
    expect(current).toBeNull();
  });
  it("serializes a queued delete ahead of a simultaneous retry", async () => {
    current = { ...native, state: "pending", ...encoded, attempted: true };
    h.api
      .mockRejectedValueOnce(Error("offline"))
      .mockResolvedValueOnce({ ok: true });
    const [cancel, retry] = await Promise.allSettled([
      remove("me", native.id),
      send("me", native.id),
    ]);
    expect(cancel.status).toBe("rejected");
    expect(retry.status).toBe("fulfilled");
    expect(h.recorder.prepare).not.toHaveBeenCalled();
    expect(h.api.mock.calls.map((call) => call[1])).toEqual([
      "DELETE",
      "DELETE",
    ]);
    expect(current).toBeNull();
  });
  it("keeps the manifest if an account switches after upload or the server has not confirmed", async () => {
    current = { ...native, state: "pending" };
    h.api.mockResolvedValueOnce(posted);
    h.upload.mockImplementationOnce(async () => {
      h.owner = "other";
      return { status: 200 };
    });
    await expect(send("me", native.id)).rejects.toThrow("owner");
    expect(h.api).toHaveBeenCalledTimes(1);
    h.owner = "me";
    h.api
      .mockResolvedValueOnce(posted.conversation)
      .mockResolvedValueOnce({ ...posted, uploadUrl: null });
    await expect(send("me", native.id)).rejects.toThrow("等待云端确认");
    expect(h.recorder.discard).not.toHaveBeenCalled();
    expect(current?.attempted).toBe(true);
  });
  it("requires new confirmation when validation discovers a partial recovery", async () => {
    current = { ...native, state: "pending" };
    h.recorder.prepare.mockResolvedValueOnce({ ...native, ...encoded });
    await expect(send("me", native.id)).rejects.toThrow("核验");
    expect(h.recorder.freeze).not.toHaveBeenCalled();
    expect(h.api).not.toHaveBeenCalled();
  });
  it("never republishes a deleted conversation after losing complete, even after relaunch or stale retry", async () => {
    current = { ...native, state: "pending" };
    h.api.mockResolvedValueOnce(posted).mockRejectedValueOnce(Error("lost"));
    await expect(send("me", native.id)).rejects.toThrow("lost");
    h.api.mockRejectedValueOnce(new RequestError(404, "已删除"));
    await expect(send("me", native.id)).rejects.toThrow("已停止自动上传");
    expect((await entries("me", true))[0]).toMatchObject({
      state: "recovered",
      cloudMissing: true,
      spaceId: null,
    });
    await send("me", native.id);
    await send("me", native.id, native.durationMs);
    expect(h.api.mock.calls.map((call) => call[0])).toEqual([
      "/api/conversations",
      "/api/conversations/native/complete",
      "/api/conversations/native",
    ]);
    expect(h.upload).toHaveBeenCalledOnce();
    expect(h.recorder.discard).not.toHaveBeenCalled();
    h.api
      .mockRejectedValueOnce(new RequestError(404, "已删除"))
      .mockResolvedValueOnce(posted)
      .mockResolvedValueOnce(complete);
    await send("me", native.id, native.durationMs, undefined, true);
    expect(h.api.mock.calls[4][2]).toMatchObject({
      id: native.id,
      spaceId: null,
    });
    expect(current).toBeNull();
    expect(h.store.size).toBe(0);
  });
  it("does not interpret offline as deletion and retries completion without recreating the record", async () => {
    current = { ...native, state: "pending" };
    h.api
      .mockResolvedValueOnce(posted)
      .mockRejectedValueOnce(Error("lost"))
      .mockRejectedValueOnce(Error("offline"));
    await expect(send("me", native.id)).rejects.toThrow("lost");
    await expect(send("me", native.id)).rejects.toThrow("offline");
    expect((await entries("me", true))[0]).toMatchObject({
      state: "pending",
      spaceId: "space-a",
    });
    h.api
      .mockResolvedValueOnce(posted.conversation)
      .mockResolvedValueOnce(complete);
    await send("me", native.id);
    expect(h.api.mock.calls.map((call) => call[0])).toEqual([
      "/api/conversations",
      "/api/conversations/native/complete",
      "/api/conversations/native",
      "/api/conversations/native",
      "/api/conversations/native/complete",
    ]);
    expect(h.upload).toHaveBeenCalledOnce();
    expect(current).toBeNull();
  });
  it("renews a failed storage PUT only when the existing owner row is still uploading", async () => {
    current = { ...native, state: "pending" };
    h.api.mockResolvedValueOnce(posted);
    h.upload.mockResolvedValueOnce({ status: 404 });
    await expect(send("me", native.id)).rejects.toThrow("未完成");
    expect((await entries("me"))[0].state).toBe("pending");
    h.api
      .mockResolvedValueOnce(posted.conversation)
      .mockResolvedValueOnce(posted)
      .mockResolvedValueOnce(complete);
    await send("me", native.id);
    expect(h.api.mock.calls[1]).toEqual(["/api/conversations/native"]);
    expect(h.upload).toHaveBeenCalledTimes(2);
    expect(current).toBeNull();
  });
  it("never mutates a moved, foreign or mismatched cloud record on an older attempt without a receipt", async () => {
    current = { ...native, state: "pending", ...encoded, attempted: true };
    h.api.mockResolvedValueOnce({ ...complete, readOnly: true });
    await expect(send("me", native.id)).rejects.toThrow("归属不匹配");
    h.api.mockResolvedValueOnce({ ...complete, id: "other" });
    await expect(send("me", native.id)).rejects.toThrow("归属不匹配");
    h.api.mockResolvedValueOnce({
      ...posted.conversation,
      spaceId: "elsewhere",
    });
    await expect(send("me", native.id)).rejects.toThrow("空间已变化");
    expect(h.recorder.discard).not.toHaveBeenCalled();
    h.api.mockResolvedValueOnce({ ...complete, spaceId: "other" });
    expect((await send("me", native.id))?.spaceId).toBe("other");
    expect(h.api.mock.calls.every((call) => call.length === 1)).toBe(true);
    expect(h.upload).not.toHaveBeenCalled();
    expect(current).toBeNull();
  });
});

describe("capture / export mutual exclusion", () => {
  it("holds the new recording action during preparation, not after export or on low disk", () => {
    expect(exportBusy({ first: { stage: "checking" } })).toBe(true);
    expect(
      exportBusy({
        first: { stage: "export", fraction: 1 },
        second: { stage: "upload" },
      }),
    ).toBe(true);
    expect(
      exportBusy({
        first: { stage: "error", manual: true, message: "空间不足" },
        second: { stage: "upload" },
      }),
    ).toBe(false);
    expect(exportBusy({ first: undefined })).toBe(false);
  });
});
