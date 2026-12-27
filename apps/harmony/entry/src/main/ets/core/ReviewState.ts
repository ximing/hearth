import type { Conversation, Member, Sentence } from './Model'

export function titleOf(value: string): string {
  return value.trim() || '围炉时光'
}

export function titleLimit(base: string): number {
  return titleOf(base).length > 64 ? 200 : 64
}

export function canEdit(row: Conversation): boolean {
  return !row.readOnly && row.status !== 'uploading'
}

// A preflight also detects a successful write whose response was lost.
// The server does not have a compare-and-set token for titles.
export function titleDecision(base: Conversation, latest: Conversation, draft: string): string {
  if (!canEdit(base) || !canEdit(latest) || latest.id !== base.id) return 'denied'
  const title = titleOf(draft)
  if (title.length > titleLimit(base.title)) return 'invalid'
  if (latest.title === title) return 'saved'
  if ((base.spaceId ?? null) !== (latest.spaceId ?? null) ||
    (latest.spaceId && latest.spaceName !== base.spaceName)) return 'space'
  if (titleOf(latest.title) !== titleOf(base.title)) return 'title'
  return 'patch'
}

export function updating(row: Conversation): boolean {
  return ['uploading', 'transcribing', 'summarizing'].includes(row.status)
}

export function scope(row: Conversation): string {
  if (row.readOnly) return (row.spaceName || '共同空间') + ' · ' + (row.ownerName || '对方') + '发起 · 只读'
  return row.spaceId ? (row.spaceName || '共同空间') + ' · 我发起' : '个人空间 · 仅自己可见'
}

export interface LineEdit {
  sentenceId: string
  text?: string
  memberId?: string | null
}

// Sending memberId even when unchanged would pin an override and prevent
// future speaker-wide corrections from affecting this line.
export function lineEdit(line: Sentence, memberId: string | null, text: string): LineEdit | null {
  const payload: LineEdit = { sentenceId: line.id }
  if (line.memberId !== memberId) payload.memberId = memberId
  if (text.trim() !== line.text) payload.text = text.trim()
  if (payload.text === undefined && payload.memberId === undefined) return null
  return payload
}

export interface Voice {
  key: string
  label: string
  color: string
  occurrence: number
  member?: Member
}

export interface TranscriptRow {
  line: Sentence
  voice: Voice
}

const colors = ['#277059', '#286A87', '#5A5785', '#AA582D', '#815633', '#924362']

// Assign stable labels before filtering. A peer's transcript carries names
// only and must never resolve those names against this account's family.
export class Transcript {
  rows: TranscriptRow[] = []
  voices: Voice[] = []
  samples: TranscriptRow[] = []
  byId: Map<string, TranscriptRow> = new Map()
  unassigned: boolean = false

  constructor(lines: Sentence[], members: Member[], readOnly: boolean) {
    const people = new Map<string, Member>()
    if (!readOnly) members.forEach((m: Member) => { people.set(m.id, m) })
    const counts = new Map<string, number>()
    const voices = new Map<string, Voice>()
    const examples = new Map<string, TranscriptRow>()
    lines.forEach((line: Sentence) => {
      const id = readOnly ? null : line.memberId
      const member = id ? people.get(id) : undefined
      const label = member?.name || line.speakerName || (line.speaker === '?' ? '未识别' : '发言人 ' + line.speaker)
      const key = id ? 'member/' + id : 'voice/' + line.speaker + '/' + label
      let voice = voices.get(key)
      if (!voice) {
        const occurrence = (counts.get(label) ?? 0) + 1
        counts.set(label, occurrence)
        voice = { key, label, occurrence, color: colors[this.voices.length % colors.length], member }
        voices.set(key, voice)
        this.voices.push(voice)
      }
      const row: TranscriptRow = { line, voice }
      this.rows.push(row)
      this.byId.set(line.id, row)
      if (!readOnly) {
        if (!id) this.unassigned = true
        const prior = examples.get(line.speaker)
        if (!prior || (!suitable(prior.line) && suitable(line))) examples.set(line.speaker, row)
      }
    })
    examples.forEach((row: TranscriptRow) => { this.samples.push(row) })
    this.voices.forEach((voice: Voice) => {
      if ((counts.get(voice.label) ?? 0) > 1) voice.label += ' · ' + voice.occurrence
    })
  }

  matching(key: string): TranscriptRow[] {
    return key ? this.rows.filter((row: TranscriptRow) => row.voice.key === key) : this.rows
  }

  citations(ids: string[]): TranscriptRow[] {
    const rows: TranscriptRow[] = []
    ids.forEach((id: string) => {
      const row = this.byId.get(id)
      if (row) rows.push(row)
    })
    return rows
  }
}

// Overlap-safe active-sentence lookup equivalent to lines.find(l => l.startMs <= ms && l.endMs > ms).
// Uses O(1) lastIdx / lastIdx+1 fast paths and O(log N) binary search over prefix maxEndMs.
export class SentenceTracker {
  private lines: Sentence[]
  private maxEnd: number[]
  private sorted: boolean
  private lastIdx: number = -1

  constructor(lines: Sentence[]) {
    this.lines = lines
    this.maxEnd = new Array<number>(lines.length)
    let sorted = true
    let running = -Infinity
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (!Number.isFinite(line.startMs) || !Number.isFinite(line.endMs)) {
        sorted = false
      } else {
        if (i > 0 && line.startMs < lines[i - 1].startMs) sorted = false
        if (line.endMs > running) running = line.endMs
      }
      this.maxEnd[i] = running
    }
    this.sorted = sorted
  }

  find(ms: number): string {
    const n = this.lines.length
    if (ms < 0 || !Number.isFinite(ms) || !n) {
      this.lastIdx = -1
      return ''
    }
    if (!this.sorted) {
      const hit = this.lines.find((line: Sentence) => line.startMs <= ms && line.endMs > ms)
      return hit?.id ?? ''
    }
    const last = this.lastIdx
    if (last >= 0 && last < n) {
      const cur = this.lines[last]
      if (cur.startMs <= ms && cur.endMs > ms && (last === 0 || this.maxEnd[last - 1] <= ms)) {
        return cur.id
      }
      const next = last + 1
      if (next < n) {
        const nxt = this.lines[next]
        if (nxt.startMs <= ms && nxt.endMs > ms && this.maxEnd[last] <= ms) {
          this.lastIdx = next
          return nxt.id
        }
      }
    }
    let lo = 0
    let hi = n - 1
    let right = -1
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      if (this.lines[mid].startMs <= ms) {
        right = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }
    if (right < 0 || this.maxEnd[right] <= ms) {
      this.lastIdx = -1
      return ''
    }
    lo = 0
    hi = right
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.maxEnd[mid] > ms) hi = mid
      else lo = mid + 1
    }
    this.lastIdx = lo
    return this.lines[lo].id
  }
}

function suitable(line: Sentence): boolean {
  const duration = line.endMs - line.startMs
  return duration >= 1800 && duration <= 12000
}

// Coverage, not amplitude. Count overlapping speakers only once in a slot.
export function coverage(lines: Sentence[], durationMs: number, count: number = 56): number[] {
  if (!lines.length || !Number.isFinite(durationMs) || durationMs <= 0 ||
    !Number.isInteger(count) || count < 1 || count > 128) return []
  const slot = durationMs / count
  const bars = new Array<number>(count).fill(0)
  const ordered = lines.filter((line: Sentence) => Number.isFinite(line.startMs) && Number.isFinite(line.endMs))
    .sort((a: Sentence, b: Sentence) => a.startMs - b.startMs)
  let until = 0
  for (const line of ordered) {
    const start = Math.max(until, line.startMs)
    const end = Math.min(durationMs, line.endMs)
    if (start >= end) continue
    for (let i = Math.floor(start / slot); i < count && i * slot < end; i++) {
      const overlap = Math.min(end, (i + 1) * slot) - Math.max(start, i * slot)
      bars[i] = Math.min(1, bars[i] + Math.max(0, overlap / slot))
    }
    until = end
  }
  return until > 0 ? bars : []
}
