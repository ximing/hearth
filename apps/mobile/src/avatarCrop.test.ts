import { describe, expect, it } from "vitest";
import { centered, frame, move, region } from "./avatarCrop";

describe("avatar crop", () => {
  it("matches the visible square in landscape and portrait", () => {
    expect(region({ width: 800, height: 600 }, centered)).toEqual({
      originX: 100,
      originY: 0,
      width: 600,
      height: 600,
    });
    expect(region({ width: 600, height: 800 }, centered)).toEqual({
      originX: 0,
      originY: 100,
      width: 600,
      height: 600,
    });
    const s = { width: 800, height: 600 };
    const left = move(s, centered, 1, 1, 1);
    expect(region(s, left).originX).toBe(0);
    expect(region(s, move(s, left, 2))).toEqual({
      originX: 150,
      originY: 150,
      width: 300,
      height: 300,
    });
  });
  it("constrains pan and zoom without exposing empty edges", () => {
    for (const size of [
      { width: 301, height: 900 },
      { width: 101, height: 101 },
      { width: 1921, height: 1280 },
    ]) {
      for (const zoom of [0.5, 1.25, 3.75, 9]) {
        for (const dx of [-99, 0, 99]) {
          const crop = move(size, centered, zoom, dx, -dx);
          const r = region(size, crop);
          expect(crop.zoom).toBeGreaterThanOrEqual(1);
          expect(crop.zoom).toBeLessThanOrEqual(4);
          expect(r.originX).toBeGreaterThanOrEqual(0);
          expect(r.originY).toBeGreaterThanOrEqual(0);
          expect(r.originX + r.width).toBeLessThanOrEqual(size.width);
          expect(r.originY + r.height).toBeLessThanOrEqual(size.height);
          expect(r.width).toBe(r.height);
          expect(Math.abs(r.width * frame(size, crop).scale - 1)).toBeLessThan(
            0.025,
          );
        }
      }
    }
  });
});
