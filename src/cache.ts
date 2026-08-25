import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import type { TaskTier } from './config.js'

const CACHE_VERSION = 1

export interface VisionResult {
  observation: string
  tier?: TaskTier
  directAnswer?: string
  usage?: TokenUsage
}

export interface VisionLookup extends VisionResult {
  cached: boolean
}

interface CacheDocument {
  version: 1
  createdAt: string
  observation: string
}

export interface VisionCacheOptions {
  persistent: boolean
  maxAgeDays: number
  directory?: string
  warn?: (message: string, error: unknown) => void
}

export function visionCacheKey(
  ref: ImageAttachmentRef,
  provider: string,
  model: string,
  prompt: string,
  maxTokens: number,
): string {
  return createHash('sha256')
    .update(JSON.stringify({
      version: CACHE_VERSION,
      attachmentId: String(ref.attachmentId),
      provider,
      model,
      prompt,
      maxTokens,
    }))
    .digest('hex')
}

function cacheDirectory(path: string | undefined): string {
  return resolve(path ?? dshHomePath('cache', 'dsh-auto-model', `vision-v${CACHE_VERSION}`))
}

function validDocument(value: unknown, maxAgeDays: number): value is CacheDocument {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Partial<CacheDocument>
  if (item.version !== CACHE_VERSION || typeof item.createdAt !== 'string' || typeof item.observation !== 'string' || item.observation.length === 0) return false
  const created = Date.parse(item.createdAt)
  if (!Number.isFinite(created)) return false
  return maxAgeDays === 0 || Date.now() - created <= maxAgeDays * 86_400_000
}

export class VisionCache {
  private readonly memory = new Map<string, string>()
  private readonly inflight = new Map<string, Promise<VisionResult>>()
  private readonly root: string
  private warned = false

  constructor(private readonly options: VisionCacheOptions) {
    this.root = cacheDirectory(options.directory)
  }

  private pathFor(key: string): string {
    return join(this.root, key.slice(0, 2), `${key}.json`)
  }

  private warn(message: string, error: unknown): void {
    if (this.warned) return
    this.warned = true
    this.options.warn?.(message, error)
  }

  private async readPersistent(key: string): Promise<string | undefined> {
    if (!this.options.persistent) return undefined
    try {
      const raw = await readFile(this.pathFor(key), 'utf8')
      const parsed: unknown = JSON.parse(raw)
      return validDocument(parsed, this.options.maxAgeDays) ? parsed.observation : undefined
    } catch (error: unknown) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') this.warn('persistent vision cache read failed; continuing with memory cache', error)
      return undefined
    }
  }

  private async writePersistent(key: string, observation: string): Promise<void> {
    if (!this.options.persistent) return
    const target = this.pathFor(key)
    const temporary = join(dirname(target), `.${key}.${process.pid}.${randomUUID()}.tmp`)
    try {
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      const document: CacheDocument = { version: CACHE_VERSION, createdAt: new Date().toISOString(), observation }
      await writeFile(temporary, `${JSON.stringify(document)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      await rename(temporary, target)
    } catch (error: unknown) {
      this.warn('persistent vision cache write failed; continuing with memory cache', error)
    }
  }

  async getOrCreate(key: string, create: () => Promise<VisionResult>): Promise<VisionLookup> {
    const memory = this.memory.get(key)
    if (memory !== undefined) return { observation: memory, cached: true }
    const active = this.inflight.get(key)
    if (active !== undefined) return { ...(await active), cached: true }

    const disk = await this.readPersistent(key)
    if (disk !== undefined) {
      this.memory.set(key, disk)
      return { observation: disk, cached: true }
    }
    const memoryAfterRead = this.memory.get(key)
    if (memoryAfterRead !== undefined) return { observation: memoryAfterRead, cached: true }
    const activeAfterRead = this.inflight.get(key)
    if (activeAfterRead !== undefined) return { ...(await activeAfterRead), cached: true }

    const task = (async (): Promise<VisionResult> => {
      const result = await create()
      this.memory.set(key, result.observation)
      await this.writePersistent(key, result.observation)
      return result
    })()
    this.inflight.set(key, task)
    try {
      return { ...(await task), cached: false }
    } finally {
      this.inflight.delete(key)
    }
  }
}
