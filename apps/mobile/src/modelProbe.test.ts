import { afterEach, expect, it, vi } from "vitest";
import { Account, api } from "./api";

vi.mock("@rabjs/react", () => ({ Service: class {} }));
vi.mock("expo-crypto", () => ({}));
vi.mock("expo-web-browser", () => ({}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: async () =>
    JSON.stringify({ user: { id: "synth" }, token: "synthetic" }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("waits for the server's 90s model probe without retrying or changing the schema timeout", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(
    (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(Error("timeout")));
      }),
  );
  vi.stubGlobal("fetch", fetch);
  await new Account().restore();
  const endpoint = "/api/settings/providers/sample/";
  const probe = api(endpoint + "test", "POST", { model: "test" }).catch(
    (e) => e,
  );
  const schema = api(endpoint + "schema", "POST", { model: "test" }).catch(
    (e) => e,
  );
  await vi.advanceTimersByTimeAsync(30000);
  expect(await schema).toMatchObject({ message: "timeout" });
  await vi.advanceTimersByTimeAsync(60000);
  expect(fetch.mock.calls[0][1].signal.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(5000);
  expect(await probe).toMatchObject({
    status: 408,
    message: expect.stringContaining("核对"),
  });
  expect(fetch).toHaveBeenCalledTimes(2);
});
