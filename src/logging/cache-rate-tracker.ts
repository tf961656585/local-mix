export interface CacheUsageSample {
  inputTokens: number;
  cachedTokens: number;
}

export interface CacheRateSnapshot {
  inputTokens: number;
  cachedTokens: number;
  rate: number;
  requestRate?: number;
  windowInputTokens?: number;
  windowCachedTokens?: number;
  windowRate?: number;
}

export interface CacheRateTracker {
  record(sample: CacheUsageSample): CacheRateSnapshot | null;
  snapshot(): CacheRateSnapshot;
  formatRate(): string;
}

export function createCacheRateTracker(): CacheRateTracker {
  let inputTokens = 0;
  let cachedTokens = 0;
  const recentSamples: CacheUsageSample[] = [];
  const recentWindowSize = 20;

  return {
    record(sample: CacheUsageSample): CacheRateSnapshot | null {
      const normalizedInput = normalizeTokenCount(sample.inputTokens);
      if (normalizedInput <= 0) {
        return null;
      }

      const normalizedCached = Math.min(
        normalizedInput,
        normalizeTokenCount(sample.cachedTokens),
      );

      inputTokens += normalizedInput;
      cachedTokens += normalizedCached;
      recentSamples.push({
        inputTokens: normalizedInput,
        cachedTokens: normalizedCached,
      });
      if (recentSamples.length > recentWindowSize) {
        recentSamples.shift();
      }

      return buildSnapshot(inputTokens, cachedTokens, {
        requestRate: buildRate(normalizedInput, normalizedCached),
        window: buildWindowSnapshot(recentSamples),
      });
    },
    snapshot(): CacheRateSnapshot {
      return buildSnapshot(inputTokens, cachedTokens, {
        window: buildWindowSnapshot(recentSamples),
      });
    },
    formatRate(): string {
      return `${buildSnapshot(inputTokens, cachedTokens).rate.toFixed(2)}%`;
    },
  };
}

function buildSnapshot(
  inputTokens: number,
  cachedTokens: number,
  extra?: {
    requestRate?: number;
    window?: { inputTokens: number; cachedTokens: number; rate: number };
  },
): CacheRateSnapshot {
  const snapshot: CacheRateSnapshot = {
    inputTokens,
    cachedTokens,
    rate: buildRate(inputTokens, cachedTokens),
  };

  if (typeof extra?.requestRate === "number") {
    snapshot.requestRate = extra.requestRate;
  }

  if (extra?.window) {
    snapshot.windowInputTokens = extra.window.inputTokens;
    snapshot.windowCachedTokens = extra.window.cachedTokens;
    snapshot.windowRate = extra.window.rate;
  }

  return snapshot;
}

function normalizeTokenCount(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.floor(value));
}

function buildWindowSnapshot(samples: CacheUsageSample[]): { inputTokens: number; cachedTokens: number; rate: number } {
  const input = samples.reduce((sum, sample) => sum + sample.inputTokens, 0);
  const cached = samples.reduce((sum, sample) => sum + sample.cachedTokens, 0);

  return {
    inputTokens: input,
    cachedTokens: cached,
    rate: buildRate(input, cached),
  };
}

function buildRate(inputTokens: number, cachedTokens: number): number {
  return inputTokens > 0 ? (cachedTokens / inputTokens) * 100 : 0;
}
