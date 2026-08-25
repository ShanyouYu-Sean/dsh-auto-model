import type { TokenUsage } from '@deepseek-ai/dsh-llm';
import type { TaskTier } from './config.js';
export interface PreparedTurn {
    tier: TaskTier;
    source: 'classifier' | 'vision' | 'fallback' | 'auxiliary';
    directAnswer?: string;
    observations: ReadonlyMap<string, string>;
    setupUsage?: TokenUsage;
    classifierCalls: number;
    visionCalls: number;
    directVisionFallback?: boolean;
}
export interface DecisionHandle {
    value: PreparedTurn;
    /** Setup usage is claimed once even when one agent turn performs many LLM steps. */
    setupUsage?: TokenUsage;
}
export declare class DecisionCache {
    private readonly maxEntries;
    private readonly entries;
    private readonly lastTierBySession;
    constructor(maxEntries: number);
    previousTier(sessionKey: string): TaskTier | undefined;
    private trim;
    acquire(turnKey: string, sessionKey: string, create: () => Promise<PreparedTurn>): Promise<DecisionHandle>;
}
//# sourceMappingURL=decision-cache.d.ts.map