import type { Context } from '@deepseek-ai/cordis';
import { LlmAdapter } from '@deepseek-ai/dsh-llm';
import type { GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm';
import { VisionCache } from './cache.js';
import type { ResolvedConfig } from './config.js';
export declare class AutoModelAdapter extends LlmAdapter {
    private readonly ctx;
    private readonly config;
    private readonly visionCache;
    private readonly classifier;
    private readonly decisions;
    constructor(ctx: Context, config: ResolvedConfig, visionCache: VisionCache);
    providerInfo(provider: string): LlmProviderInfo;
    private assertModel;
    private virtualModel;
    listModels(provider: string): Promise<readonly LlmModelInfo[]>;
    resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo>;
    private log;
    private logFailure;
    private metadata;
    private directEligible;
    private prepare;
    private route;
    private trace;
    private traceText;
    private validateRoute;
    private direct;
    private downstreamOptions;
    stream(options: GenerateOptions): AsyncIterable<StreamChunk>;
}
//# sourceMappingURL=adapter.d.ts.map