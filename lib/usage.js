export function addUsage(...items) {
    const present = items.filter((item) => item !== undefined);
    if (present.length === 0)
        return undefined;
    const sum = (field) => present.reduce((total, item) => total + (item[field] ?? 0), 0);
    const cacheReadTokens = sum('cacheReadTokens');
    const cacheWriteTokens = sum('cacheWriteTokens');
    const reasoningTokens = sum('reasoningTokens');
    return {
        inputTokens: sum('inputTokens'),
        outputTokens: sum('outputTokens'),
        ...(cacheReadTokens === 0 ? {} : { cacheReadTokens }),
        ...(cacheWriteTokens === 0 ? {} : { cacheWriteTokens }),
        ...(reasoningTokens === 0 ? {} : { reasoningTokens }),
    };
}
//# sourceMappingURL=usage.js.map