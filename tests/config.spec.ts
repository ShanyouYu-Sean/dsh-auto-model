import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Config, resolveConfig } from '../src/config.js'

describe('resolveConfig', () => {
  it('materializes the four requested DeepSeek routes', () => {
    const config = resolveConfig()
    assert.deepEqual(
      Object.values(config.routes).map(route => [route.tier, route.model, route.reasoningEffort]),
      [
        ['simple', 'deepseek-v4-flash', 'low'],
        ['standard', 'deepseek-v4-flash', 'high'],
        ['complex', 'deepseek-v4-pro', 'high'],
        ['research', 'deepseek-v4-pro', 'max'],
      ],
    )
  })

  it('materializes defaults when Cordis supplies only an override', () => {
    const parsed = Config({ decisionLogLevel: 'warn' })
    assert.equal(parsed.routes?.length, 4)
    assert.equal(parsed.classifierModel, 'deepseek-v4-flash')
    assert.equal(parsed.classifierMaxTokens, 512)
    assert.deepEqual(parsed.migrateSessionIds, [])
    assert.equal(parsed.decisionLogLevel, 'warn')
  })

  it('requires exactly one route for every semantic tier', () => {
    assert.throws(() => resolveConfig({ routes: [
      { tier: 'simple', provider: 'one', model: 'a', reasoningEffort: 'low' },
      { tier: 'simple', provider: 'one', model: 'b', reasoningEffort: 'high' },
      { tier: 'complex', provider: 'one', model: 'c', reasoningEffort: 'high' },
      { tier: 'research', provider: 'one', model: 'd', reasoningEffort: 'max' },
    ] }), /duplicate route/)
    assert.throws(() => resolveConfig({ routes: [
      { tier: 'simple', provider: 'one', model: 'a', reasoningEffort: 'low' },
      { tier: 'standard', provider: 'one', model: 'b', reasoningEffort: 'high' },
      { tier: 'complex', provider: 'one', model: 'c', reasoningEffort: 'high' },
    ] }), /missing route/)
  })

  it('rejects recursive providers and invalid log levels', () => {
    assert.throws(() => resolveConfig({ provider: 'deepseek-official' }), /must differ/)
    assert.throws(() => resolveConfig({ decisionLogLevel: 'loud' }), /decisionLogLevel/)
  })
})
