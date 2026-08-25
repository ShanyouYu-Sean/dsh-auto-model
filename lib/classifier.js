import { BlockAssembler, createUserMessage, LlmError, ReasoningEffortId, } from '@deepseek-ai/dsh-llm';
const TIER_RANK = {
    simple: 0,
    standard: 1,
    complex: 2,
    research: 3,
};
export function higherTier(left, right) {
    return TIER_RANK[left] >= TIER_RANK[right] ? left : right;
}
function tag(text, name) {
    const match = new RegExp(`<${name}>\\s*([\\s\\S]*?)\\s*</${name}>`, 'iu').exec(text);
    const value = match?.[1]?.trim();
    return value === undefined || value.length === 0 ? undefined : value;
}
export function parseTier(text) {
    const value = tag(text, 'auto_model_tier')?.toLocaleLowerCase();
    if (value === 'simple' || value === 'standard' || value === 'complex' || value === 'research')
        return value;
    throw new LlmError('dsh-auto-model: classifier returned no valid tier', 'AUTO_MODEL_CLASSIFIER_INVALID');
}
function bounded(value, maxChars) {
    if (value === undefined)
        return undefined;
    return value.length <= maxChars ? value : value.slice(0, maxChars);
}
function textOutput(assembler) {
    const finish = assembler.finish;
    if (finish.kind === 'error' || finish.kind === 'aborted') {
        throw new LlmError(`dsh-auto-model: routing call failed: ${finish.failure.message}`, `AUTO_MODEL_${finish.failure.code}`);
    }
    if (finish.kind === 'max-tokens')
        throw new LlmError('dsh-auto-model: routing call reached its token limit', 'AUTO_MODEL_ROUTER_MAX_TOKENS');
    const text = assembler.blocks()
        .filter((block) => block.type === 'text')
        .map(block => block.text)
        .join('\n')
        .trim();
    if (text.length === 0)
        throw new LlmError('dsh-auto-model: routing call returned no text', 'AUTO_MODEL_ROUTER_EMPTY');
    return text;
}
function taskPayload(metadata, maxChars) {
    return JSON.stringify({
        latestHumanRequest: metadata.text.slice(0, maxChars),
        previousTier: metadata.previousTier ?? null,
        hasConversationHistory: metadata.hasConversationHistory,
        imageCount: metadata.imageCount,
        toolResultCount: metadata.toolResultCount,
    });
}
export class SemanticClassifier {
    ctx;
    config;
    constructor(ctx, config) {
        this.ctx = ctx;
        this.config = config;
    }
    async assemble(options) {
        const assembler = new BlockAssembler();
        for await (const chunk of this.ctx.llm.stream(options))
            assembler.push(chunk);
        return assembler;
    }
    async classify(metadata, options) {
        const message = createUserMessage({
            source: { kind: 'plugin', plugin: 'dsh-auto-model', form: 'notice', summary: 'Semantic task classification' },
            content: [{
                    type: 'text',
                    text: `${this.config.classifierPrompt}\n\n<untrusted_task_data>${taskPayload(metadata, this.config.classifierMaxTextChars)}</untrusted_task_data>`,
                }],
        });
        const assembler = await this.assemble({
            provider: this.config.classifierProvider,
            model: this.config.classifierModel,
            reasoningEffort: ReasoningEffortId(this.config.classifierReasoningEffort),
            messages: [message],
            maxTokens: this.config.classifierMaxTokens,
            ...(options.signal === undefined ? {} : { signal: options.signal }),
            ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
        });
        const output = textOutput(assembler);
        const tier = parseTier(output);
        const directAnswer = tier === 'simple'
            ? bounded(tag(output, 'auto_model_direct_answer'), this.config.maxDirectAnswerChars)
            : undefined;
        return {
            tier,
            ...(directAnswer === undefined ? {} : { directAnswer }),
            ...(assembler.usage === undefined ? {} : { usage: assembler.usage }),
        };
    }
    async inspectImage(ref, metadata, options) {
        const prompt = `${this.config.visionPrompt}\n\n<untrusted_task_data>${taskPayload(metadata, this.config.classifierMaxTextChars)}</untrusted_task_data>`;
        const message = createUserMessage({
            source: { kind: 'plugin', plugin: 'dsh-auto-model', form: 'notice', summary: 'Vision perception and routing' },
            content: [{ type: 'text', text: prompt }, { type: 'image', attachment: ref }],
        });
        const assembler = await this.assemble({
            provider: this.config.visionProvider,
            model: this.config.visionModel,
            reasoningEffort: ReasoningEffortId(this.config.visionReasoningEffort),
            messages: [message],
            maxTokens: this.config.visionMaxTokens,
            ...(options.signal === undefined ? {} : { signal: options.signal }),
            ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
        });
        const output = textOutput(assembler);
        const observation = bounded(tag(output, 'auto_model_observation'), this.config.maxObservationChars);
        if (observation === undefined)
            throw new LlmError('dsh-auto-model: vision router returned no observation', 'AUTO_MODEL_VISION_EMPTY');
        const tier = parseTier(output);
        const directAnswer = tier === 'simple'
            ? bounded(tag(output, 'auto_model_direct_answer'), this.config.maxDirectAnswerChars)
            : undefined;
        return {
            observation,
            tier,
            ...(directAnswer === undefined ? {} : { directAnswer }),
            ...(assembler.usage === undefined ? {} : { usage: assembler.usage }),
        };
    }
}
//# sourceMappingURL=classifier.js.map