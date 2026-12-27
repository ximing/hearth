export interface RecordingStatus {
  percent: number
  durationMs: number
  savedMs: number
  level: number
  warning: string
  recording: boolean
  reason: string
}

export interface RecordingResult {
  durationMs: number
  parts: number
  gap: boolean
  damagedTail: boolean
  path: string
}

export function run(operation: string, directory: string, argument: number): Promise<RecordingResult>
export function status(directory: string): RecordingStatus
export function cancelExport(directory?: string): void
