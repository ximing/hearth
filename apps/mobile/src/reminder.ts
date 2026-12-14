// The recorder supplies accumulated capture time, with pauses already excluded.
// A late UI poll may cross a boundary, but a clock jump must not replay old cues.
const INTERVAL_MS = 10 * 60 * 1000;
const POLL_GAP_MS = 3000;
export const RECORDING_LIMIT_MS = 5 * 60 * 60 * 1000;
export const reminderKey = (userId: string) => "ten-minute-tone/" + userId;

export class ReminderClock {
  private id = "";
  private previous: number | null = null;
  private consumed = 0;

  start(id: string, ms: number) {
    if (this.id !== id) {
      this.id = id;
      this.consumed = 0;
    }
    this.previous = null;
    this.observe(ms, false);
  }

  stop() {
    this.previous = null;
  }

  observe(ms: number, audible: boolean): number | null {
    if (!Number.isFinite(ms) || ms < 0 || !this.id) return null;
    const previous = this.previous;
    const bucket = Math.floor(ms / INTERVAL_MS);
    this.previous = ms;
    if (bucket <= this.consumed) return null;
    this.consumed = bucket;
    if (
      !audible ||
      previous === null ||
      ms - previous > POLL_GAP_MS ||
      ms >= RECORDING_LIMIT_MS
    )
      return null;
    return bucket * 10;
  }
}
