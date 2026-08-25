import type { Context } from '@deepseek-ai/cordis';
import { Config } from './config.js';
import type { Config as PluginConfig } from './config.js';
export { AutoModelAdapter } from './adapter.js';
export { VisionCache, visionCacheKey } from './cache.js';
export { SemanticClassifier, higherTier, parseTier } from './classifier.js';
export { Config, resolveConfig } from './config.js';
export type { Config as AutoModelConfig, ResolvedConfig, ResolvedRoute, RouteConfig, TaskTier, } from './config.js';
export { DecisionCache } from './decision-cache.js';
export { installSessionMigration, migrationHeader } from './migration.js';
export { addUsage } from './usage.js';
export declare const name = "dsh-auto-model";
export declare const inject: string[];
export { Config as defaultConfigSchema };
export declare function apply(ctx: Context, config: PluginConfig): void;
//# sourceMappingURL=index.d.ts.map