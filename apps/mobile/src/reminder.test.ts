import { describe, expect, it } from "vitest";
import { ReminderClock, RECORDING_LIMIT_MS, reminderKey } from "./reminder";

const ten = 600_000;
describe("ten-minute recording reminders", () => {
  it("does not count the reflection timer, then emits one cue on each live crossing", () => {
    const timer = new ReminderClock();
    expect(timer.observe(ten - 100, true)).toBeNull();
    expect(timer.observe(ten, true)).toBeNull();
    timer.start("one", 0);
    const hits: number[] = [];
    for (let ms = 0; ms < ten * 3 + 500; ms += 150) {
      const minutes = timer.observe(ms, true);
      if (minutes !== null) hits.push(minutes);
    }
    expect(hits).toEqual([10, 20, 30]);
  });

  it("allows skipped frames, ignores duplicates and a recorder clock rollback", () => {
    const timer = new ReminderClock();
    timer.start("one", ten - 500);
    expect(timer.observe(ten + 640, true)).toBe(10);
    expect(timer.observe(ten + 640, true)).toBeNull();
    expect(timer.observe(ten - 50, true)).toBeNull();
    expect(timer.observe(ten + 80, true)).toBeNull();
    expect(timer.observe(Number.NaN, true)).toBeNull();
    expect(timer.observe(-1, true)).toBeNull();
  });

  it("preserves active duration across a manual pause and starts fresh on a new recording", () => {
    const timer = new ReminderClock();
    timer.start("one", ten - 100);
    timer.stop();
    timer.start("one", ten - 100);
    expect(timer.observe(ten + 50, true)).toBe(10);
    timer.stop();
    timer.start("one", ten - 10);
    expect(timer.observe(ten, true)).toBeNull();
    timer.stop();
    timer.start("two", 0);
    timer.observe(ten - 20, true);
    expect(timer.observe(ten, true)).toBe(10);
  });

  it("discards milestones already passed at an interruption or in the background", () => {
    const timer = new ReminderClock();
    timer.start("one", ten - 100);
    timer.stop();
    timer.start("one", ten + 50);
    expect(timer.observe(ten + 200, true)).toBeNull();
    timer.observe(ten * 2 - 100, true);
    expect(timer.observe(ten * 2, false)).toBeNull();
    expect(timer.observe(ten * 2 + 100, true)).toBeNull();
    timer.observe(ten * 3 - 100, true);
    expect(timer.observe(ten * 3, true)).toBe(30);
  });

  it("never catches up after a suspended JS thread or a forward clock jump", () => {
    const timer = new ReminderClock();
    timer.start("one", ten - 50);
    expect(timer.observe(ten + 25_000, true)).toBeNull();
    expect(timer.observe(ten * 4, true)).toBeNull();
    expect(timer.observe(ten * 4 + 100, true)).toBeNull();
    timer.observe(ten * 5 - 140, true);
    expect(timer.observe(ten * 5 + 12, true)).toBe(50);
  });

  it("isolates account choices and does not replay a muted cue when switched on", () => {
    expect(reminderKey("a")).not.toBe(reminderKey("b"));
    const timer = new ReminderClock();
    timer.start("one", ten - 80);
    expect(timer.observe(ten, false)).toBeNull();
    expect(timer.observe(ten + 80, true)).toBeNull();
    timer.observe(ten * 2 - 80, true);
    expect(timer.observe(ten * 2, true)).toBe(20);
  });

  it("does not sound on stop, a late callback, or the automatic five-hour cutoff", () => {
    const timer = new ReminderClock();
    timer.start("one", ten - 10);
    timer.stop();
    expect(timer.observe(ten, true)).toBeNull();
    timer.start("long", RECORDING_LIMIT_MS - 90);
    expect(timer.observe(RECORDING_LIMIT_MS, true)).toBeNull();
    expect(timer.observe(RECORDING_LIMIT_MS + 10, true)).toBeNull();
  });
});
