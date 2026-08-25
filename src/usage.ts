import type { TokenUsage } from '@deepseek-ai/dsh-llm'

export function addUsage(...items: readonly (TokenUsage | undefined)[]): TokenUsage | undefined {
  const present = items.filter((item): item is TokenUsage => item !== undefined)
  if (present.length === 0) return undefined
  const sum = (field: keyof TokenUsage): number => present.reduce((total, item) => total + (item[field] ?? 0), 0)
  const cacheReadTokens = sum('cacheReadTokens')
  const cacheWriteTokens = sum('cacheWriteTokens')
  const reasoningTokens = sum('reasoningTokens')
  return {
    inputTokens: sum('inputTokens'),
    outputTokens: sum('outputTokens'),
    ...(cacheReadTokens === 0 ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === 0 ? {} : { cacheWriteTokens }),
    ...(reasoningTokens === 0 ? {} : { reasoningTokens }),
  }
}
