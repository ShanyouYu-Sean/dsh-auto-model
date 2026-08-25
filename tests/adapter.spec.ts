import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { AttachmentId, type ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import LlmRuntime, {
  createAssistantMessage,
  createUserMessage,
  LlmAdapter,
  ReasoningEffortId,
  type GenerateOptions,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { AutoModelAdapter } from '../src/adapter.js'
import { VisionCache } from '../src/cache.js'
import { resolveConfig } from '../src/config.js'
import { AUTO_ROUTE_TRACE_MARKER } from '../src/messages.js'

const IMAGE: ImageAttachmentRef = {
  attachmentId: AttachmentId('sha256-auto-model-image'),
  mediaType: 'image/png',
  bytes: 1234,
  width: 640,
  height: 480,
}

function response(text: string, usage = { inputTokens: 10, outputTokens: 4 }): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

class RecordingAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  classifierOutput = '<auto_model_tier>standard</auto_model_tier><auto_model_direct_answer></auto_model_direct_answer>'
  visionOutput = '<auto_model_tier>complex</auto_model_tier><auto_model_direct_answer></auto_model_direct_answer><auto_model_observation>OCR: 42</auto_model_observation>'

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({
      provider,
      id: model,
      name: model,
      inputModalities: model === 'vision' ? ['text', 'image'] : ['text'],
      context: { contextWindow: 100_000 },
      reasoning: {
        efforts: ['low', 'high', 'max'].map(id => ({ id: ReasoningEffortId(id), name: id })),
        defaultEffort: ReasoningEffortId('high'),
      },
    })
  }

  override async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    if (options.model === 'classifier') yield * response(this.classifierOutput, { inputTokens: 11, outputTokens: 5 })
    else if (options.model === 'vision') yield * response(this.visionOutput, { inputTokens: 13, outputTokens: 7 })
    else yield * response('FINAL', { inputTokens: 20, outputTokens: 8 })
  }
}

async function fixture(): Promise<{ ctx: Context; upstream: RecordingAdapter }> {
  const ctx = new Context()
  await ctx.plugin(LlmRuntime)
  const upstream = new RecordingAdapter()
  ctx.llm.registerAdapter(['upstream'], upstream)
  const directory = await mkdtemp(join(tmpdir(), 'dsh-auto-model-test-'))
  const config = resolveConfig({
    classifierProvider: 'upstream',
    classifierModel: 'classifier',
    visionProvider: 'upstream',
    visionModel: 'vision',
    persistentVisionCache: false,
    visionCacheDirectory: directory,
    logDecisions: false,
    routes: [
      { tier: 'simple', provider: 'upstream', model: 'flash', reasoningEffort: 'low' },
      { tier: 'standard', provider: 'upstream', model: 'flash', reasoningEffort: 'high' },
      { tier: 'complex', provider: 'upstream', model: 'pro', reasoningEffort: 'high' },
      { tier: 'research', provider: 'upstream', model: 'pro', reasoningEffort: 'max' },
    ],
  })
  const cache = new VisionCache({ persistent: false, maxAgeDays: 0, directory })
  ctx.llm.registerAdapter(['auto-model'], new AutoModelAdapter(ctx, config, cache))
  return { ctx, upstream }
}

async function collect(ctx: Context, options: Omit<GenerateOptions, 'provider' | 'model'>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of ctx.llm.stream({ provider: 'auto-model', model: 'auto', ...options })) chunks.push(chunk)
  return chunks
}

function user(text: string, withImage = false) {
  return createUserMessage({
    source: { kind: 'user' },
    content: [{ type: 'text' as const, text }, ...(withImage ? [{ type: 'image' as const, attachment: IMAGE }] : [])],
  })
}

describe('AutoModelAdapter', () => {
  it('advertises one multimodal virtual Auto model', async () => {
    const { ctx } = await fixture()
    const info = await ctx.llm.resolveModelInfo('auto-model', 'auto')
    assert.deepEqual(info.inputModalities, ['text', 'image'])
    assert.equal(info.reasoning?.defaultEffort, 'auto')
    assert.deepEqual(info.reasoning?.efforts.map(effort => String(effort.id)), ['auto'])
  })

  for (const [tier, expectedModel, expectedEffort] of [
    ['simple', 'flash', 'low'],
    ['standard', 'flash', 'high'],
    ['complex', 'pro', 'high'],
    ['research', 'pro', 'max'],
  ] as const) {
    it(`routes semantic tier ${tier} to ${expectedModel}/${expectedEffort}`, async () => {
      const { ctx, upstream } = await fixture()
      upstream.classifierOutput = `<auto_model_tier>${tier}</auto_model_tier><auto_model_direct_answer></auto_model_direct_answer>`
      await collect(ctx, { messages: [user('generic task')], system: 'SYSTEM' })
      assert.deepEqual(upstream.requests.map(request => request.model), ['classifier', expectedModel])
      assert.equal(upstream.requests[1]?.reasoningEffort, expectedEffort)
    })
  }

  it('classifies once per user turn across multiple agent steps', async () => {
    const { ctx, upstream } = await fixture()
    const message = user('same turn')
    await collect(ctx, { messages: [message], system: 'SYSTEM' })
    await collect(ctx, { messages: [message], system: 'SYSTEM' })
    assert.equal(upstream.requests.filter(request => request.model === 'classifier').length, 1)
    assert.equal(upstream.requests.filter(request => request.model === 'flash').length, 2)
  })

  it('uses vision for images, strips image blocks, and aggregates setup usage', async () => {
    const { ctx, upstream } = await fixture()
    const chunks = await collect(ctx, {
      messages: [user('analyze this', true)],
      system: 'SYSTEM',
      tools: [
        { name: 'read_image', description: 'Read an image', parameters: {} },
        { name: 'bash', description: 'Run a command', parameters: {} },
      ],
    })
    assert.deepEqual(upstream.requests.map(request => request.model), ['vision', 'pro'])
    const finalRequest = upstream.requests[1]
    assert.equal(finalRequest?.messages.some(message => message.content.some(block => block.type === 'image')), false)
    const finalMessages = finalRequest?.messages[0]?.content.map(block => block.type === 'text' ? block.text : '').join('') ?? ''
    assert.match(finalMessages, /OCR: 42/)
    assert.doesNotMatch(finalMessages, /sha256-auto-model-image/)
    assert.match(finalRequest?.system ?? '', /untrusted perceptual data/)
    assert.match(finalRequest?.system ?? '', /Do not locate, copy, reopen/)
    assert.deepEqual(finalRequest?.tools?.map(tool => tool.name), ['bash'])
    const routeTrace = chunks.find(chunk => chunk.type === 'reasoning-delta')
    assert.match(routeTrace?.type === 'reasoning-delta' ? routeTrace.text : '', /Auto Route/)
    assert.match(routeTrace?.type === 'reasoning-delta' ? routeTrace.text : '', /最终模型：upstream\/pro/)
    assert.match(routeTrace?.type === 'reasoning-delta' ? routeTrace.text : '', /Reasoning：high/)
    assert.match(routeTrace?.type === 'reasoning-delta' ? routeTrace.text : '', /视觉模型：upstream\/vision · low/)
    assert.equal(chunks.find(chunk => chunk.type === 'text-delta')?.index, 1)
    const finish = chunks.find(chunk => chunk.type === 'finish')
    const replay = finish?.type === 'finish' ? finish.replayState?.response as { kind?: string; trace?: { model?: string } } : undefined
    assert.equal(replay?.kind, 'dsh-auto-model-route')
    assert.equal(replay?.trace?.model, 'pro')
    const usage = chunks.find(chunk => chunk.type === 'usage')
    assert.deepEqual(usage?.type === 'usage' ? usage.usage : undefined, { inputTokens: 33, outputTokens: 15 })
  })

  it('keeps read_image available when no image was preprocessed', async () => {
    const { ctx, upstream } = await fixture()
    await collect(ctx, {
      messages: [user('inspect a file later')],
      system: 'SYSTEM',
      tools: [{ name: 'read_image', description: 'Read an image', parameters: {} }],
    })
    assert.deepEqual(upstream.requests.at(-1)?.tools?.map(tool => tool.name), ['read_image'])
  })

  it('removes persisted Auto Route blocks before the next upstream request', async () => {
    const { ctx, upstream } = await fixture()
    const prior = createAssistantMessage({
      source: { provider: 'auto-model', model: 'auto' },
      content: [
        { type: 'reasoning', text: `Auto Route\n${AUTO_ROUTE_TRACE_MARKER}` },
        { type: 'reasoning', text: 'real model reasoning remains' },
        { type: 'text', text: 'prior answer' },
      ],
    })
    await collect(ctx, {
      messages: [user('first'), prior, user('continue')],
      system: 'SYSTEM',
    })
    const serialized = JSON.stringify(upstream.requests.at(-1)?.messages) ?? ''
    assert.doesNotMatch(serialized, /dsh-auto-model-route:v1/)
    assert.match(serialized, /real model reasoning remains/)
    assert.match(serialized, /prior answer/)
  })

  it('reuses a vision observation and semantically classifies a later turn', async () => {
    const { ctx, upstream } = await fixture()
    const first = user('what is this', true)
    await collect(ctx, { messages: [first], system: 'SYSTEM' })
    const second = user('continue')
    await collect(ctx, { messages: [first, second], system: 'SYSTEM' })
    assert.equal(upstream.requests.filter(request => request.model === 'vision').length, 1)
    assert.equal(upstream.requests.filter(request => request.model === 'classifier').length, 1)
  })

  it('can reuse the classifier response directly only without system or tools', async () => {
    const { ctx, upstream } = await fixture()
    upstream.classifierOutput = '<auto_model_tier>simple</auto_model_tier><auto_model_direct_answer>DIRECT</auto_model_direct_answer>'
    const chunks = await collect(ctx, { messages: [user('hello')] })
    assert.deepEqual(upstream.requests.map(request => request.model), ['classifier'])
    assert.equal(chunks.find(chunk => chunk.type === 'text-delta')?.type === 'text-delta'
      ? chunks.find(chunk => chunk.type === 'text-delta')?.text
      : undefined, 'DIRECT')
    assert.equal(chunks.find(chunk => chunk.type === 'text-delta')?.index, 1)
    const routeTrace = chunks.find(chunk => chunk.type === 'reasoning-delta')
    assert.match(routeTrace?.type === 'reasoning-delta' ? routeTrace.text : '', /direct answer/)
  })

  it('uses the safe complex fallback when classifier output is invalid', async () => {
    const { ctx, upstream } = await fixture()
    upstream.classifierOutput = 'not a valid route'
    await collect(ctx, { messages: [user('ambiguous')], system: 'SYSTEM' })
    assert.equal(upstream.requests.at(-1)?.model, 'pro')
    assert.equal(upstream.requests.at(-1)?.reasoningEffort, 'high')
  })

  it('routes auxiliary calls cheaply without running the classifier', async () => {
    const { ctx, upstream } = await fixture()
    const chunks = await collect(ctx, { messages: [user('title me')], purpose: 'session-title' })
    assert.deepEqual(upstream.requests.map(request => request.model), ['flash'])
    assert.equal(upstream.requests[0]?.reasoningEffort, 'low')
    assert.equal(chunks.some(chunk => chunk.type === 'reasoning-delta'), false)
  })
})
