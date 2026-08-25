import type { Context } from '@deepseek-ai/cordis';
import type { EpochHeader } from '@deepseek-ai/dsh-session';
import type { ResolvedConfig } from './config.js';
export declare function migrationHeader(current: EpochHeader | undefined, config: ResolvedConfig): EpochHeader | undefined;
export declare function installSessionMigration(ctx: Context, config: ResolvedConfig): void;
//# sourceMappingURL=migration.d.ts.map