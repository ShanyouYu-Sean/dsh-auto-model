import { AutoModelAdapter } from './adapter.js';
import { VisionCache } from './cache.js';
import { Config, resolveConfig } from './config.js';
import { installSessionMigration } from './migration.js';
export { AutoModelAdapter } from './adapter.js';
export { VisionCache, visionCacheKey } from './cache.js';
export { SemanticClassifier, higherTier, parseTier } from './classifier.js';
export { Config, resolveConfig } from './config.js';
export { DecisionCache } from './decision-cache.js';
export { installSessionMigration, migrationHeader } from './migration.js';
export { addUsage } from './usage.js';
export const name = 'dsh-auto-model';
export const inject = ['llm', 'sessions'];
export { Config as defaultConfigSchema };
export function apply(ctx, config) {
    const resolved = resolveConfig(config);
    const visionCache = new VisionCache({
        persistent: resolved.persistentVisionCache,
        maxAgeDays: resolved.visionCacheMaxAgeDays,
        ...(resolved.visionCacheDirectory === undefined ? {} : { directory: resolved.visionCacheDirectory }),
        warn: (message, error) => {
            ctx.logger.warn(`dsh-auto-model: ${message}`);
            ctx.logger.warn(error);
        },
    });
    ctx.llm.registerAdapter([resolved.provider], new AutoModelAdapter(ctx, resolved, visionCache));
    installSessionMigration(ctx, resolved);
}
//# sourceMappingURL=index.js.map