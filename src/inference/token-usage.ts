export interface TokenUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly cachedPromptTokens?: number;
}

export function reportedCacheUsage(value: unknown, promptTokens: number): Pick<TokenUsage, "cachedPromptTokens"> {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= promptTokens
    ? { cachedPromptTokens: value } : {};
}

/** Some providers and older journal records only report overall token counts. */
export function sumTokenUsage(reports: readonly TokenUsage[]): TokenUsage | null {
  if (!reports.length) return null;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let cached = 0;
  for (const report of reports) {
    promptTokens += report.promptTokens;
    completionTokens += report.completionTokens;
    totalTokens += report.totalTokens;
    cached += report.cachedPromptTokens ?? 0;
  }
  const cacheUsage = reports.every(report => report.cachedPromptTokens !== undefined)
    ? { cachedPromptTokens: cached } : {};
  return { promptTokens, completionTokens, totalTokens, ...cacheUsage };
}
