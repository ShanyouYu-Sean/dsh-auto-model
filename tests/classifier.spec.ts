import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { higherTier, parseTier } from '../src/classifier.js'

describe('classifier parsing', () => {
  it('accepts only a valid tagged tier', () => {
    assert.equal(parseTier('<auto_model_tier>standard</auto_model_tier>'), 'standard')
    assert.throws(() => parseTier('research'), /no valid tier/)
  })

  it('selects the more capable result across multiple images', () => {
    assert.equal(higherTier('simple', 'complex'), 'complex')
    assert.equal(higherTier('research', 'standard'), 'research')
  })
})
