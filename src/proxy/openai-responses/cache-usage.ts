export interface OpenAICacheUsage {
  inputTokens: number;
  cachedTokens: number;
}

export function extractOpenAICacheUsage(responseBody: unknown): OpenAICacheUsage | undefined {
  if (!isRecord(responseBody) || !isRecord(responseBody.usage)) {
    return undefined;
  }

  const inputTokens = readTokenCount(responseBody.usage.input_tokens, responseBody.usage.prompt_tokens);
  if (inputTokens <= 0) {
    return undefined;
  }

  const cachedTokens = Math.min(
    inputTokens,
    readCachedTokens(responseBody.usage.input_tokens_details, responseBody.usage.prompt_tokens_details),
  );

  return {
    inputTokens,
    cachedTokens,
  };
}

function readCachedTokens(primary: unknown, fallback: unknown): number {
  return readTokenCount(readCachedTokenValue(primary), readCachedTokenValue(fallback));
}

function readCachedTokenValue(value: unknown): unknown {
  if (!isRecord(value)) {
    return undefined;
  }

  return value.cached_tokens;
}

function readTokenCount(primary: unknown, fallback: unknown): number {
  if (typeof primary === "number" && Number.isFinite(primary) && primary > 0) {
    return Math.floor(primary);
  }

  if (typeof fallback === "number" && Number.isFinite(fallback) && fallback > 0) {
    return Math.floor(fallback);
  }

  return 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
