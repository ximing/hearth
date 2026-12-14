import { beforeEach, describe, it, expect, vi } from "vitest";
import { entries, journal, persist, remove, send } from "./outbox";
import type { Local } from "./model";
const h = vi.hoisted(() => ({
  files: new Set<string>(),
  store: new Map<string, string>(),
  api: vi.fn(),
  upload: vi.fn(),
  owner: "me",
}));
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
  RequestError: class extends Error {},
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
    h.api.mockResolvedValueOnce({ conversation: final, uploadUrl: null });
    await send("me", row.id);
    expect(h.api.mock.calls[2][2].id).toBe(row.id);
    expect(h.upload).toHaveBeenCalledOnce();
    expect(h.files.size).toBe(0);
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
