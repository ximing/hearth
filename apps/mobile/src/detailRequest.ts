import type { Detail } from "./model";

export type DetailRequest = { generation: number; pending?: number };

// A slow GET must survive subsequent poll ticks. Editing or leaving the
// screen increments generation, so an obsolete request cannot publish or
// clear a newer request even if it finishes first.
export async function refreshDetail(
  state: DetailRequest,
  read: () => Promise<Detail>,
  show: (item: Detail) => void,
  fail: (error: unknown) => void,
) {
  if (state.pending === state.generation) return;
  const token = ++state.generation;
  state.pending = token;
  try {
    const item = await read();
    if (token === state.generation) show(item);
  } catch (error) {
    if (token === state.generation) fail(error);
  } finally {
    if (state.pending === token) state.pending = undefined;
  }
}
