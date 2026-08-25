import type { Context } from '@deepseek-ai/cordis';
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment';
import type { GenerateOptions, TokenUsage } from '@deepseek-ai/dsh-llm';
import type { ResolvedConfig, TaskTier } from './config.js';
import type { VisionResult } from './cache.js';
export interface ClassificationResult {
    tier: TaskTier;
    directAnswer?: string;
    usage?: TokenUsage;
}
export interface TaskMetadata {
    text: string;
    previousTier?: TaskTier;
    hasConversationHistory: boolean;
    imageCount: number;
    toolResultCount: number;
}
export declare function higherTier(left: TaskTier, right: TaskTier): TaskTier;
export declare function parseTier(text: string): TaskTier;
export declare class SemanticClassifier {
    private readonly ctx;
    private readonly config;
    constructor(ctx: Context, config: ResolvedConfig);
    private assemble;
    classify(metadata: TaskMetadata, options: GenerateOptions): Promise<ClassificationResult>;
    inspectImage(ref: ImageAttachmentRef, metadata: TaskMetadata, options: GenerateOptions): Promise<VisionResult>;
}
//# sourceMappingURL=classifier.d.ts.map