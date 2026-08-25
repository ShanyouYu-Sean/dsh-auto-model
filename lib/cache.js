import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { dshHomePath } from '@deepseek-ai/dsh-home-paths';
const CACHE_VERSION = 1;
export function visionCacheKey(ref, provider, model, prompt, maxTokens) {
    return createHash('sha256')
        .update(JSON.stringify({
        version: CACHE_VERSION,
        attachmentId: String(ref.attachmentId),
        provider,
        model,
        prompt,
        maxTokens,
    }))
        .digest('hex');
}
function cacheDirectory(path) {
    return resolve(path ?? dshHomePath('cache', 'dsh-auto-model', `vision-v${CACHE_VERSION}`));
}
function validDocument(value, maxAgeDays) {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return false;
    const item = value;
    if (item.version !== CACHE_VERSION || typeof item.createdAt !== 'string' || typeof item.observation !== 'string' || item.observation.length === 0)
        return false;
    const created = Date.parse(item.createdAt);
    if (!Number.isFinite(created))
        return false;
    return maxAgeDays === 0 || Date.now() - created <= maxAgeDays * 86_400_000;
}
export class VisionCache {
    options;
    memory = new Map();
    inflight = new Map();
    root;
    warned = false;
    constructor(options) {
        this.options = options;
        this.root = cacheDirectory(options.directory);
    }
    pathFor(key) {
        return join(this.root, key.slice(0, 2), `${key}.json`);
    }
    warn(message, error) {
        if (this.warned)
            return;
        this.warned = true;
        this.options.warn?.(message, error);
    }
    async readPersistent(key) {
        if (!this.options.persistent)
            return undefined;
        try {
            const raw = await readFile(this.pathFor(key), 'utf8');
            const parsed = JSON.parse(raw);
            return validDocument(parsed, this.options.maxAgeDays) ? parsed.observation : undefined;
        }
        catch (error) {
            const code = error.code;
            if (code !== 'ENOENT')
                this.warn('persistent vision cache read failed; continuing with memory cache', error);
            return undefined;
        }
    }
    async writePersistent(key, observation) {
        if (!this.options.persistent)
            return;
        const target = this.pathFor(key);
        const temporary = join(dirname(target), `.${key}.${process.pid}.${randomUUID()}.tmp`);
        try {
            await mkdir(dirname(target), { recursive: true, mode: 0o700 });
            const document = { version: CACHE_VERSION, createdAt: new Date().toISOString(), observation };
            await writeFile(temporary, `${JSON.stringify(document)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
            await rename(temporary, target);
        }
        catch (error) {
            this.warn('persistent vision cache write failed; continuing with memory cache', error);
        }
    }
    async getOrCreate(key, create) {
        const memory = this.memory.get(key);
        if (memory !== undefined)
            return { observation: memory, cached: true };
        const active = this.inflight.get(key);
        if (active !== undefined)
            return { ...(await active), cached: true };
        const disk = await this.readPersistent(key);
        if (disk !== undefined) {
            this.memory.set(key, disk);
            return { observation: disk, cached: true };
        }
        const memoryAfterRead = this.memory.get(key);
        if (memoryAfterRead !== undefined)
            return { observation: memoryAfterRead, cached: true };
        const activeAfterRead = this.inflight.get(key);
        if (activeAfterRead !== undefined)
            return { ...(await activeAfterRead), cached: true };
        const task = (async () => {
            const result = await create();
            this.memory.set(key, result.observation);
            await this.writePersistent(key, result.observation);
            return result;
        })();
        this.inflight.set(key, task);
        try {
            return { ...(await task), cached: false };
        }
        finally {
            this.inflight.delete(key);
        }
    }
}
//# sourceMappingURL=cache.js.map