import { LlmAdapter, LlmError, ReasoningEffortId, } from '@deepseek-ai/dsh-llm';
import { SemanticClassifier, higherTier } from './classifier.js';
import { VisionCache, visionCacheKey } from './cache.js';
import { DecisionCache } from './decision-cache.js';
import { AUTO_ROUTE_TRACE_MARKER, collectImageRefs, currentHumanMessage, humanUserCount, messageImageRefs, messageText, replaceImagesWithObservations, stripAutoRouteTraces, VISION_SECURITY_SUFFIX, } from './messages.js';
import { addUsage } from './usage.js';
function usageText(usage) {
    if (usage === undefined)
        return 'setupTokens=0';
    return `setupInput=${usage.inputTokens} setupCacheRead=${usage.cacheReadTokens ?? 0} setupOutput=${usage.outputTokens} setupReasoning=${usage.reasoningTokens ?? 0}`;
}
function finishErrorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
function withoutRedundantImageReader(tools) {
    if (tools === undefined)
        return undefined;
    return tools.filter(tool => tool.name !== 'read_image');
}
function indexedChunk(chunk, offset) {
    if (offset === 0 || chunk.type === 'usage' || chunk.type === 'finish')
        return chunk;
    return { ...chunk, index: chunk.index + offset };
}
function routeReplayState(trace, upstream, blockOffset) {
    return {
        response: {
            kind: 'dsh-auto-model-route',
            trace,
            ...(upstream === undefined ? {} : { upstream: upstream.response }),
        },
        ...(upstream?.blocks === undefined ? {} : { blocks: [...Array.from({ length: blockOffset }, () => null), ...upstream.blocks] }),
    };
}
export class AutoModelAdapter extends LlmAdapter {
    ctx;
    config;
    visionCache;
    classifier;
    decisions;
    constructor(ctx, config, visionCache) {
        super();
        this.ctx = ctx;
        this.config = config;
        this.visionCache = visionCache;
        this.classifier = new SemanticClassifier(ctx, config);
        this.decisions = new DecisionCache(config.maxDecisionCacheEntries);
    }
    providerInfo(provider) {
        if (provider !== this.config.provider)
            throw new LlmError(`dsh-auto-model: unknown provider "${provider}"`, 'INVALID_PROVIDER');
        return { id: provider, name: 'Auto Model' };
    }
    assertModel(provider, model) {
        if (provider !== this.config.provider || model !== this.config.model) {
            throw new LlmError(`dsh-auto-model: expected ${this.config.provider}/${this.config.model}`, 'INVALID_MODEL');
        }
    }
    async virtualModel(provider, model, signal) {
        this.assertModel(provider, model);
        const baseRoute = this.config.routes[this.config.fallbackTier];
        const base = await this.ctx.llm.resolveModelInfo(baseRoute.provider, baseRoute.model, signal);
        const auto = ReasoningEffortId('auto');
        return {
            ...base,
            provider,
            id: model,
            name: 'Auto Model · Semantic Router',
            description: 'Automatically selects a text/vision model and reasoning effort for each user task.',
            inputModalities: ['text', 'image'],
            reasoning: {
                efforts: [{ id: auto, name: 'Auto', description: 'Semantic model and reasoning-effort routing.' }],
                defaultEffort: auto,
            },
        };
    }
    async listModels(provider) {
        return [await this.virtualModel(provider, this.config.model)];
    }
    resolveModel(provider, model, signal) {
        return this.virtualModel(provider, model, signal);
    }
    log(line, level = this.config.decisionLogLevel) {
        if (level === 'warn')
            process.stderr.write(`${line}\n`);
        else if (level === 'debug')
            this.ctx.logger.debug(line);
        else
            this.ctx.logger.info(line);
    }
    logFailure(stage, error) {
        this.log(`dsh-auto-model: ${stage} failed; using safe fallback: ${finishErrorMessage(error)}`, 'warn');
    }
    metadata(options, previousTier) {
        const current = currentHumanMessage(options.messages);
        const currentIndex = current === undefined ? -1 : options.messages.indexOf(current);
        const toolResultCount = options.messages
            .slice(currentIndex + 1)
            .filter(message => message.source.kind === 'tool')
            .length;
        return {
            text: messageText(current),
            ...(previousTier === undefined ? {} : { previousTier }),
            hasConversationHistory: humanUserCount(options.messages) > 1,
            imageCount: messageImageRefs(current).length,
            toolResultCount,
        };
    }
    directEligible(options, directAnswer) {
        return this.config.enableDirectAnswer
            && directAnswer !== undefined
            && humanUserCount(options.messages) === 1
            && options.system === undefined
            && (options.tools?.length ?? 0) === 0;
    }
    async prepare(options, sessionKey) {
        if (options.purpose !== undefined) {
            return {
                tier: 'simple',
                source: 'auxiliary',
                observations: new Map(),
                classifierCalls: 0,
                visionCalls: 0,
            };
        }
        const previousTier = this.decisions.previousTier(sessionKey);
        const metadata = this.metadata(options, previousTier);
        const refs = collectImageRefs(options.messages);
        if (refs.length > this.config.maxImagesPerRequest) {
            throw new LlmError(`dsh-auto-model: request contains ${refs.length} images; configured limit is ${this.config.maxImagesPerRequest}`, 'AUTO_MODEL_IMAGE_LIMIT');
        }
        const observations = new Map();
        let setupUsage;
        let selectedTier;
        let directAnswer;
        let visionCalls = 0;
        try {
            for (const ref of refs) {
                const key = visionCacheKey(ref, this.config.visionProvider, this.config.visionModel, this.config.visionPrompt, this.config.visionMaxTokens);
                const result = await this.visionCache.getOrCreate(key, () => this.classifier.inspectImage(ref, metadata, options));
                observations.set(String(ref.attachmentId), result.observation);
                if (!result.cached) {
                    visionCalls += 1;
                    setupUsage = addUsage(setupUsage, result.usage);
                    if (result.tier !== undefined)
                        selectedTier = selectedTier === undefined ? result.tier : higherTier(selectedTier, result.tier);
                    if (refs.length === 1 && result.directAnswer !== undefined)
                        directAnswer = result.directAnswer;
                }
            }
        }
        catch (error) {
            this.logFailure('vision router', error);
            return {
                tier: this.config.fallbackTier,
                source: 'fallback',
                observations,
                ...(setupUsage === undefined ? {} : { setupUsage }),
                classifierCalls: 0,
                visionCalls,
                directVisionFallback: true,
            };
        }
        if (selectedTier !== undefined) {
            return {
                tier: selectedTier,
                source: 'vision',
                ...(this.directEligible(options, directAnswer) ? { directAnswer } : {}),
                observations,
                ...(setupUsage === undefined ? {} : { setupUsage }),
                classifierCalls: 0,
                visionCalls,
            };
        }
        try {
            const result = await this.classifier.classify(metadata, options);
            setupUsage = addUsage(setupUsage, result.usage);
            return {
                tier: result.tier,
                source: 'classifier',
                ...(this.directEligible(options, result.directAnswer) ? { directAnswer: result.directAnswer } : {}),
                observations,
                ...(setupUsage === undefined ? {} : { setupUsage }),
                classifierCalls: 1,
                visionCalls,
            };
        }
        catch (error) {
            this.logFailure('text classifier', error);
            return {
                tier: this.config.fallbackTier,
                source: 'fallback',
                observations,
                ...(setupUsage === undefined ? {} : { setupUsage }),
                classifierCalls: 1,
                visionCalls,
            };
        }
    }
    route(tier) {
        return this.config.routes[tier];
    }
    trace(prepared, route) {
        const direct = prepared.directAnswer !== undefined;
        const final = direct
            ? prepared.source === 'vision'
                ? {
                    provider: this.config.visionProvider,
                    model: this.config.visionModel,
                    reasoningEffort: this.config.visionReasoningEffort,
                }
                : {
                    provider: this.config.classifierProvider,
                    model: this.config.classifierModel,
                    reasoningEffort: this.config.classifierReasoningEffort,
                }
            : prepared.directVisionFallback === true
                ? {
                    provider: this.config.visionProvider,
                    model: this.config.visionModel,
                    reasoningEffort: this.config.visionReasoningEffort,
                }
                : route;
        return {
            version: 1,
            tier: prepared.tier,
            source: prepared.source,
            provider: final.provider,
            model: final.model,
            reasoningEffort: final.reasoningEffort,
            direct,
            classifierCalls: prepared.classifierCalls,
            visionCalls: prepared.visionCalls,
            visionCacheHits: Math.max(0, prepared.observations.size - prepared.visionCalls),
        };
    }
    traceText(trace) {
        const lines = [
            'Auto Route',
            `任务等级：${trace.tier}`,
            `最终模型：${trace.provider}/${trace.model}`,
            `Reasoning：${trace.reasoningEffort}`,
            `决策来源：${trace.source}${trace.direct ? ' · direct answer' : ''}`,
        ];
        if (trace.visionCalls > 0) {
            lines.push(`视觉模型：${this.config.visionProvider}/${this.config.visionModel} · ${this.config.visionReasoningEffort}`);
        }
        else if (trace.visionCacheHits > 0) {
            lines.push(`视觉观察：缓存命中 ${trace.visionCacheHits}`);
        }
        if (trace.classifierCalls > 0) {
            lines.push(`分类模型：${this.config.classifierProvider}/${this.config.classifierModel} · ${this.config.classifierReasoningEffort}`);
        }
        lines.push(AUTO_ROUTE_TRACE_MARKER);
        return lines.join('\n');
    }
    async validateRoute(route, signal) {
        const model = await this.ctx.llm.resolveModelInfo(route.provider, route.model, signal);
        if (model.reasoning !== undefined && !model.reasoning.efforts.some(effort => String(effort.id) === route.reasoningEffort)) {
            throw new LlmError(`dsh-auto-model: ${route.provider}/${route.model} does not support reasoning effort "${route.reasoningEffort}"`, 'AUTO_MODEL_INVALID_ROUTE');
        }
    }
    async *direct(answer, usage) {
        yield { type: 'block-start', index: 0, blockType: 'text' };
        yield { type: 'text-delta', index: 0, text: answer };
        yield { type: 'block-end', index: 0, block: { type: 'text', text: answer } };
        if (usage !== undefined)
            yield { type: 'usage', usage };
        yield { type: 'finish', reason: { kind: 'stop' } };
    }
    downstreamOptions(options, prepared, route) {
        const cleanMessages = stripAutoRouteTraces(options.messages, this.config.provider, this.config.model);
        if (prepared.directVisionFallback === true) {
            return {
                ...options,
                provider: this.config.visionProvider,
                model: this.config.visionModel,
                reasoningEffort: ReasoningEffortId(this.config.visionReasoningEffort),
                messages: cleanMessages,
            };
        }
        const hasObservations = prepared.observations.size > 0;
        const tools = hasObservations ? withoutRedundantImageReader(options.tools) : options.tools;
        let messages = cleanMessages;
        if (hasObservations)
            messages = replaceImagesWithObservations(messages, prepared.observations);
        return {
            ...options,
            provider: route.provider,
            model: route.model,
            reasoningEffort: ReasoningEffortId(route.reasoningEffort),
            ...(tools === undefined ? {} : { tools }),
            messages,
            ...(hasObservations
                ? { system: options.system === undefined || options.system.length === 0 ? VISION_SECURITY_SUFFIX : `${options.system}\n\n${VISION_SECURITY_SUFFIX}` }
                : {}),
        };
    }
    async *stream(options) {
        this.assertModel(options.provider, options.model);
        if (options.reasoningEffort !== undefined && String(options.reasoningEffort) !== 'auto') {
            throw new LlmError('dsh-auto-model: the virtual model supports only the Auto effort', 'AUTO_MODEL_INVALID_EFFORT');
        }
        const current = currentHumanMessage(options.messages);
        const sessionKey = String(options.sessionId ?? 'no-session');
        const turnKey = `${sessionKey}|${String(current?.id ?? 'no-user-message')}|purpose:${options.purpose ?? 'conversation'}`;
        const handle = await this.decisions.acquire(turnKey, sessionKey, () => this.prepare(options, sessionKey));
        const prepared = handle.value;
        const route = this.route(prepared.tier);
        const trace = this.trace(prepared, route);
        const traceEnabled = prepared.source !== 'auxiliary';
        const blockOffset = traceEnabled ? 1 : 0;
        if (this.config.logDecisions) {
            this.log(`dsh-auto-model: tier=${prepared.tier} source=${prepared.source} route=${route.provider}/${route.model} effort=${route.reasoningEffort} classifierCalls=${prepared.classifierCalls} visionCalls=${prepared.visionCalls} direct=${prepared.directAnswer !== undefined} ${usageText(handle.setupUsage)}`);
        }
        if (traceEnabled) {
            const text = this.traceText(trace);
            yield { type: 'block-start', index: 0, blockType: 'reasoning' };
            yield { type: 'reasoning-delta', index: 0, text };
            yield { type: 'block-end', index: 0, block: { type: 'reasoning', text } };
        }
        if (prepared.directAnswer !== undefined) {
            for await (const chunk of this.direct(prepared.directAnswer, handle.setupUsage)) {
                if (chunk.type === 'finish') {
                    yield { ...chunk, replayState: routeReplayState(trace, chunk.replayState, blockOffset) };
                }
                else
                    yield indexedChunk(chunk, blockOffset);
            }
            return;
        }
        if (prepared.directVisionFallback !== true)
            await this.validateRoute(route, options.signal);
        const downstream = this.downstreamOptions(options, prepared, route);
        let pendingSetupUsage = handle.setupUsage;
        for await (const chunk of this.ctx.llm.stream(downstream)) {
            if (chunk.type === 'usage') {
                yield { type: 'usage', usage: addUsage(pendingSetupUsage, chunk.usage) ?? chunk.usage };
                pendingSetupUsage = undefined;
                continue;
            }
            if (chunk.type === 'finish' && pendingSetupUsage !== undefined) {
                yield { type: 'usage', usage: pendingSetupUsage };
                pendingSetupUsage = undefined;
            }
            if (chunk.type === 'finish') {
                yield traceEnabled
                    ? { ...chunk, replayState: routeReplayState(trace, chunk.replayState, blockOffset) }
                    : chunk;
            }
            else
                yield indexedChunk(chunk, blockOffset);
        }
    }
}
//# sourceMappingURL=adapter.js.map