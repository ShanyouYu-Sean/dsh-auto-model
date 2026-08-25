import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { resolveConfig } from '../src/config.js'
import { migrationHeader } from '../src/migration.js'

describe('session migration', () => {
  it('preserves the request envelope while replacing only model selection', () => {
    const system = 'preserved system'
    const current = {
      config: {
        provider: 'deepseek-official',
        model: 'deepseek-v4-pro',
        reasoningEffort: ReasoningEffortId('max'),
        maxTokens: 8192,
      },
      system,
    }
    const next = migrationHeader(current, resolveConfig())
    assert.deepEqual(next, {
      config: {
        provider: 'auto-model',
        model: 'auto',
        reasoningEffort: ReasoningEffortId('auto'),
        maxTokens: 8192,
      },
      system,
    })
  })

  it('is a no-op for blank and already migrated sessions', () => {
    const config = resolveConfig()
    assert.equal(migrationHeader(undefined, config), undefined)
    assert.equal(migrationHeader({
      config: {
        provider: 'auto-model',
        model: 'auto',
        reasoningEffort: ReasoningEffortId('auto'),
      },
    }, config), undefined)
  })
})
