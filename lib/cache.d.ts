import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment';
import type { TokenUsage } from '@deepseek-ai/dsh-llm';
import type { TaskTier } from './config.js';
export interface VisionResult {
    observation: string;
    tier?: TaskTier;
    directAnswer?: string;
    usage?: TokenUsage;
}
export interface VisionLookup extends VisionResult {
    cached: boolean;
}
export interface VisionCacheOptions {
    persistent: boolean;
    maxAgeDays: number;
    directory?: string;
    warn?: (message: string, error: unknown) => void;
}
export declare function visionCacheKey(ref: ImageAttachmentRef, provider: string, model: string, prompt: string, maxTokens: number): string;
export declare class VisionCache {
    private readonly options;
    private readonly memory;
    private readonly inflight;
    private readonly root;
    private warned;
    constructor(options: VisionCacheOptions);
    private pathFor;
    private warn;
    private readPersistent;
    private writePersistent;
    getOrCreate(key: string, create: () => Promise<VisionResult>): Promise<VisionLookup>;
}
//# sourceMappingURL=cache.d.ts.map