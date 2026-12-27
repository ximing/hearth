import recorder, { RecordingResult, RecordingStatus } from 'libhearth.so'

export interface CaptureStatus extends RecordingStatus {}

export interface CaptureScan {
  durationMs: number
  parts: number
  gap: boolean
  damagedTail: boolean
}

// The caller persists account, destination, consent and session id in this
// directory before start(). Never resume a recovered journal implicitly.
export class Capture {
  private dir: string
  private queue: Promise<void> = Promise.resolve()
  private epoch: number = 0

  constructor(dir: string) {
    this.dir = dir
  }

  private submit(operation: string): Promise<RecordingResult> {
    const epoch = this.epoch
    const job = this.queue.then(async (): Promise<RecordingResult> => {
      if ((operation === 'start' || operation === 'resume') && epoch !== this.epoch) {
        throw new Error('已离开录音页，请回到前台确认后继续。')
      }
      return recorder.run(operation, this.dir, 0)
    })
    this.queue = job.then((): void => {}).catch((): void => {})
    return job
  }

  async start(): Promise<void> {
    await this.submit('start')
  }

  async pause(): Promise<void> {
    this.epoch++
    await this.submit('pause')
  }

  async resume(): Promise<void> {
    await this.submit('resume')
  }

  async stop(): Promise<CaptureScan> {
    this.epoch++
    return this.submit('stop')
  }

  status(): CaptureStatus {
    return recorder.status(this.dir)
  }

  static async scan(dir: string): Promise<CaptureScan> {
    return recorder.run('scan', dir, 0)
  }

  static async preview(dir: string, part: number = 0): Promise<string> {
    const result = await recorder.run('preview', dir, part)
    return result.path
  }

  static async prepare(dir: string, expectedMs: number, report: (label: string, percent?: number) => void): Promise<string> {
    let previous = 0
    const timer = setInterval(() => {
      const percent = recorder.status(dir).percent
      if (percent > previous) {
        previous = percent
        report('正在导出原声 · ' + percent + '%', percent)
      }
    }, 300)
    try {
      const result = await recorder.run('prepare', dir, expectedMs)
      report('正在核对文件', 100)
      return result.path
    } finally {
      clearInterval(timer)
    }
  }

  static cancelExport(dir: string = ''): void {
    recorder.cancelExport(dir)
  }

  static async syncDir(path: string): Promise<void> {
    await recorder.run('syncDir', path, 0)
  }

  static async discard(dir: string): Promise<void> {
    await recorder.run('discard', dir, 0)
  }

  static async cleanupPreview(dir: string): Promise<void> {
    await recorder.run('cleanupPreview', dir, 0)
  }
}
