import { clock, type Conversation, type Member, type Sentence } from "./model";

// Keep the same label and colour when the list is filtered. In a shared
// transcript a corrected sentence can have a different name on the same
// diarization channel. Only use the display name sent with the sentence.
export function transcriptRows(
  lines: Sentence[],
  members: Member[],
  readOnly: boolean,
) {
  const profiles = new Map(
    readOnly ? [] : members.map((m) => [m.id, m.name] as const),
  );
  const speakers = new Map<
    string,
    { name: string; index: number; occurrence: number }
  >();
  const counts = new Map<string, number>();
  function identity(line: Sentence) {
    const id = readOnly ? null : line.memberId;
    const name =
      (id && profiles.get(id)) ||
      line.speakerName ||
      (line.speaker === "?" ? "未识别" : "发言人 " + line.speaker);
    return {
      key: id ? "member/" + id : "voice/" + line.speaker + "/" + name,
      name,
    };
  }
  const rows = lines.map((line) => {
    const { key, name } = identity(line);
    if (!speakers.has(key)) {
      const occurrence = (counts.get(name) ?? 0) + 1;
      counts.set(name, occurrence);
      speakers.set(key, { name, index: speakers.size, occurrence });
    }
    return { line, key, time: clock(line.startMs / 1000) };
  });
  const labels = new Map<string, { name: string; index: number }>();
  for (const [key, { name, index, occurrence }] of speakers) {
    labels.set(key, {
      name: counts.get(name)! > 1 ? name + " · " + occurrence : name,
      index,
    });
  }
  return { rows, labels };
}

// Only routine, completed reviews can hide processing controls.
export function canCollapseDetails(
  record: Pick<Conversation, "status" | "error" | "stale">,
  fallbackPrivate: boolean,
) {
  return (
    record.status === "done" &&
    !record.error &&
    !record.stale &&
    !fallbackPrivate
  );
}
