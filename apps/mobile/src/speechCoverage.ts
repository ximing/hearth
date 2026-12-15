import type { Sentence } from "./model";

// Fraction of each time slot covered by one or more utterances. Not loudness.
// Sort a copy and only count the uncovered suffix of overlapping speech.
export function speechCoverage(
  lines: readonly Pick<Sentence, "startMs" | "endMs">[],
  durationMs: number,
  count = 56,
) {
  if (
    !lines.length ||
    !Number.isFinite(durationMs) ||
    durationMs <= 0 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 128
  )
    return null;
  const slot = durationMs / count;
  const bars = Array<number>(count).fill(0);
  let until = 0;
  for (const { startMs, endMs } of lines
    .filter((l) => Number.isFinite(l.startMs) && Number.isFinite(l.endMs))
    .sort((a, b) => a.startMs - b.startMs)) {
    const start = Math.max(until, startMs);
    const end = Math.min(durationMs, endMs);
    if (start >= end) continue;
    for (let i = Math.floor(start / slot); i < count && i * slot < end; i++) {
      const overlap = Math.min(end, (i + 1) * slot) - Math.max(start, i * slot);
      bars[i] = Math.min(1, bars[i] + Math.max(0, overlap / slot));
    }
    until = end;
  }
  return until > 0 ? bars : null;
}
