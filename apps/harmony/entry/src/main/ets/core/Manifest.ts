import type { RecordItem } from './Policy'

interface Manifest {
  version: number
  owner: string
  row: RecordItem
}

interface Envelope {
  body: string
  crc: number
}

// CRC-32 over the two bytes of each UTF-16 code unit, including Chinese text.
// This is for detecting corrupt local writes. Ownership is checked separately.
function checksum(body: string): number {
  let sum = 0xffffffff
  for (let i = 0; i < body.length; i++) {
    sum ^= body.charCodeAt(i)
    for (let bit = 0; bit < 16; bit++) sum = (sum >>> 1) ^ ((sum & 1) ? 0xedb88320 : 0)
  }
  return (sum ^ 0xffffffff) >>> 0
}

export function encodeManifest(owner: string, row: RecordItem): string {
  const data: Manifest = { version: 1, owner, row }
  const body = JSON.stringify(data)
  const envelope: Envelope = { body, crc: checksum(body) }
  return JSON.stringify(envelope)
}

export function decodeManifest(text: string, owner: string, id: string): RecordItem {
  const envelope = JSON.parse(text) as Envelope
  const invalid = new Error('本机录音清单损坏或账号不匹配，已保留原声。')
  let row: RecordItem
  if (envelope.body === undefined && envelope.crc === undefined) {
    // Earlier builds stored a bare row inside the owner's private directory.
    // Never silently send audio based on an unchecked legacy destination.
    row = JSON.parse(text) as RecordItem
    if (row.state === 'pending') row.state = 'recovered'
    if (!['recording', 'recovered', 'deleting'].includes(row.state)) throw invalid
  } else {
    if (typeof envelope.body !== 'string' || checksum(envelope.body) !== envelope.crc) throw invalid
    const data = JSON.parse(envelope.body) as Manifest
    if (data.version !== 1 || data.owner !== owner) throw invalid
    row = data.row
  }
  if (!owner || !id || !row || row.id !== id || !Array.isArray(row.memberIds) ||
    typeof row.startedAt !== 'string' || !Number.isFinite(Date.parse(row.startedAt)) ||
    typeof row.title !== 'string' || typeof row.gap !== 'boolean' ||
    !Number.isSafeInteger(row.durationMs) || row.durationMs < 0 ||
    !Number.isSafeInteger(row.parts) || row.parts < 0 ||
    !['recording', 'recovered', 'pending', 'deleting', 'done'].includes(row.state) ||
    !['', 'creating', 'issued', 'confirming', 'held'].includes(row.phase)) throw invalid
  return row
}

export interface AudioScan {
  durationMs: number
  parts: number
  gap: boolean
  damagedTail: boolean
}

export function finalize(row: RecordItem, scan: AudioScan, interrupted: boolean): void {
  row.durationMs = scan.durationMs
  row.parts = scan.parts
  row.gap = row.gap || scan.gap || scan.parts > 1
  row.state = interrupted || row.gap || !scan.durationMs || scan.parts !== 1 || scan.damagedTail ? 'recovered' : 'pending'
}

// A UI retry for an ordinary pending upload is not recovery consent.
export function needsReview(row: RecordItem, scan: AudioScan, confirmed: boolean): boolean {
  return row.gap || scan.gap || scan.parts !== 1 || row.parts !== scan.parts ||
    row.durationMs !== scan.durationMs || !scan.durationMs ||
    (scan.damagedTail && !(confirmed && row.state === 'recovered'))
}
