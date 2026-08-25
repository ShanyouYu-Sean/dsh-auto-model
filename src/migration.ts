import type { Context } from '@deepseek-ai/cordis'
import { canonicalHeader, SessionId } from '@deepseek-ai/dsh-session'
import type { EpochHeader, Session } from '@deepseek-ai/dsh-session'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type { ResolvedConfig } from './config.js'

export function migrationHeader(current: EpochHeader | undefined, config: ResolvedConfig): EpochHeader | undefined {
  if (current === undefined) return undefined
  if (
    current.config.provider === config.provider
    && current.config.model === config.model
    && String(current.config.reasoningEffort) === 'auto'
  ) return undefined

  const {
    provider: _provider,
    model: _model,
    reasoningEffort: _reasoningEffort,
    ...preservedConfig
  } = current.config
  return canonicalHeader({
    config: {
      ...preservedConfig,
      provider: config.provider,
      model: config.model,
      reasoningEffort: ReasoningEffortId('auto'),
    },
    ...(current.system === undefined ? {} : { system: current.system }),
    ...(current.tools === undefined ? {} : { tools: current.tools }),
  })
}

async function migrateSession(ctx: Context, session: Session, config: ResolvedConfig): Promise<void> {
  if (!config.migrateSessionIds.includes(String(session.id))) return
  const header = migrationHeader(session.requestHeader(), config)
  if (header === undefined) return
  session.append('request/header', { header, reason: 'change' })
  await ctx.sessions.flush(session)
  ctx.logger.info(`dsh-auto-model: migrated session ${String(session.id)} to ${config.provider}/${config.model}/auto`)
}

export function installSessionMigration(ctx: Context, config: ResolvedConfig): void {
  if (config.migrateSessionIds.length === 0) return
  const migrate = (session: Session) => migrateSession(ctx, session, config).catch((error: unknown) => {
    ctx.logger.warn(`dsh-auto-model: failed to migrate session ${String(session.id)}`)
    ctx.logger.warn(error)
  })
  ctx.on('session/created', migrate)
  for (const sessionId of config.migrateSessionIds) {
    const session = ctx.sessions.get(SessionId(sessionId))
    if (session !== undefined) void migrate(session)
  }
}
