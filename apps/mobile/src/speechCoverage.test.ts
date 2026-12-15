import { expect, it } from "vitest";
import { speechCoverage } from "./speechCoverage";
const line = (startMs: number, endMs: number) => ({ startMs, endMs });
it("uses the union of actual utterance times without double counting or reordering the transcript", () => {
  const lines = [line(125, 175), line(100, 150), line(50, 120), line(310, 360)];
  expect(speechCoverage(lines, 400, 4)).toEqual([0.5, 0.75, 0, 0.5]);
  expect(lines[0].startMs).toBe(125);
});
it("clips speech to audio bounds and falls back to elapsed time when no usable sentence remains", () => {
  const invalid = [line(60, 20), line(0, 0), line(120, 200), line(NaN, 50)];
  expect(speechCoverage(invalid, 100)).toBeNull();
  expect(speechCoverage([line(-100, 30), line(75, 200)], 100, 2)).toEqual([
    0.6, 0.5,
  ]);
  expect(speechCoverage([], 100)).toBeNull();
  expect(speechCoverage([line(0, 10)], 0)).toBeNull();
});
it("keeps the timeline bounded for a long recording", () => {
  const duration = 7200000;
  const lines = Array.from({ length: 36000 }, (_, i) =>
    line(i * 200, i * 200 + 200),
  );
  const result = speechCoverage(lines, duration)!;
  expect(result.length).toBe(56);
  for (const coverage of result) expect(coverage).toBeCloseTo(1);
});
