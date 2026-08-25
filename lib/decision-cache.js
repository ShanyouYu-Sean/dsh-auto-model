export class DecisionCache {
    maxEntries;
    entries = new Map();
    lastTierBySession = new Map();
    constructor(maxEntries) {
        this.maxEntries = maxEntries;
    }
    previousTier(sessionKey) {
        const value = this.lastTierBySession.get(sessionKey);
        if (value !== undefined) {
            this.lastTierBySession.delete(sessionKey);
            this.lastTierBySession.set(sessionKey, value);
        }
        return value;
    }
    trim() {
        while (this.entries.size > this.maxEntries) {
            const oldest = this.entries.keys().next().value;
            if (oldest === undefined)
                break;
            this.entries.delete(oldest);
        }
        while (this.lastTierBySession.size > this.maxEntries) {
            const oldest = this.lastTierBySession.keys().next().value;
            if (oldest === undefined)
                break;
            this.lastTierBySession.delete(oldest);
        }
    }
    async acquire(turnKey, sessionKey, create) {
        let entry = this.entries.get(turnKey);
        if (entry === undefined) {
            const promise = create();
            entry = { promise, usageClaimed: false };
            this.entries.set(turnKey, entry);
            this.trim();
        }
        else {
            this.entries.delete(turnKey);
            this.entries.set(turnKey, entry);
        }
        try {
            const value = await entry.promise;
            if (value.source !== 'auxiliary') {
                this.lastTierBySession.delete(sessionKey);
                this.lastTierBySession.set(sessionKey, value.tier);
            }
            const setupUsage = entry.usageClaimed ? undefined : value.setupUsage;
            entry.usageClaimed = true;
            return { value, ...(setupUsage === undefined ? {} : { setupUsage }) };
        }
        catch (error) {
            this.entries.delete(turnKey);
            throw error;
        }
    }
}
//# sourceMappingURL=decision-cache.js.map