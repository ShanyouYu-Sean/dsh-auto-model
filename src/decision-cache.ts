import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import type { TaskTier } from './config.js'

export interface PreparedTurn {
  tier: TaskTier
  source: 'classifier' | 'vision' | 'fallback' | 'auxiliary'
  directAnswer?: string
  observations: ReadonlyMap<string, string>
  setupUsage?: TokenUsage
  classifierCalls: number
  visionCalls: number
  directVisionFallback?: boolean
}

export interface DecisionHandle {
  value: PreparedTurn
  /** Setup usage is claimed once even when one agent turn performs many LLM steps. */
  setupUsage?: TokenUsage
}

interface Entry {
  promise: Promise<PreparedTurn>
  usageClaimed: boolean
}

export class DecisionCache {
  private readonly entries = new Map<string, Entry>()
  private readonly lastTierBySession = new Map<string, TaskTier>()

  constructor(private readonly maxEntries: number) {}

  previousTier(sessionKey: string): TaskTier | undefined {
    const value = this.lastTierBySession.get(sessionKey)
    if (value !== undefined) {
      this.lastTierBySession.delete(sessionKey)
      this.lastTierBySession.set(sessionKey, value)
    }
    return value
  }

  private trim(): void {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
    while (this.lastTierBySession.size > this.maxEntries) {
      const oldest = this.lastTierBySession.keys().next().value as string | undefined
      if (oldest === undefined) break
      this.lastTierBySession.delete(oldest)
    }
  }

  async acquire(
    turnKey: string,
    sessionKey: string,
    create: () => Promise<PreparedTurn>,
  ): Promise<DecisionHandle> {
    let entry = this.entries.get(turnKey)
    if (entry === undefined) {
      const promise = create()
      entry = { promise, usageClaimed: false }
      this.entries.set(turnKey, entry)
      this.trim()
    } else {
      this.entries.delete(turnKey)
      this.entries.set(turnKey, entry)
    }
    try {
      const value = await entry.promise
      if (value.source !== 'auxiliary') {
        this.lastTierBySession.delete(sessionKey)
        this.lastTierBySession.set(sessionKey, value.tier)
      }
      const setupUsage = entry.usageClaimed ? undefined : value.setupUsage
      entry.usageClaimed = true
      return { value, ...(setupUsage === undefined ? {} : { setupUsage }) }
    } catch (error: unknown) {
      this.entries.delete(turnKey)
      throw error
    }
  }
}
