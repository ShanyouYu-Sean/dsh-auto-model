import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { addUsage } from '../src/usage.js'

describe('addUsage', () => {
  it('keeps disjoint input, cache and reasoning counters', () => {
    assert.deepEqual(addUsage(
      { inputTokens: 10, outputTokens: 3, cacheReadTokens: 20, reasoningTokens: 2 },
      { inputTokens: 7, outputTokens: 5, cacheWriteTokens: 4, reasoningTokens: 1 },
    ), {
      inputTokens: 17,
      outputTokens: 8,
      cacheReadTokens: 20,
      cacheWriteTokens: 4,
      reasoningTokens: 3,
    })
  })
})
