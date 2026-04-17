import type { SlotName } from "../domain/slot.js";
import type { UpstreamApi } from "../config/types.js";
import { createCacheRateTracker } from "./cache-rate-tracker.js";

export interface Logger {
  info(message: string): void;
  error(message: string): void;
  requestRouted(slot: SlotName, upstreamApi: UpstreamApi, upstreamModel: string, upstreamUrl: string): void;
  upstreamFailed(status: number, upstreamUrl: string, detail?: string): void;
  adapterFailed(slot: SlotName, message: string): void;
  observeOpenAICache(inputTokens: number, cachedTokens: number): void;
}

export function createLogger(): Logger {
  const cacheRateTracker = createCacheRateTracker();

  function format(message: string): string {
    return `[cache rate:${cacheRateTracker.formatRate()}] [local-mix] ${message}`;
  }

  return {
    info(message: string) {
      console.log(format(message));
    },
    error(message: string) {
      console.error(format(message));
    },
    requestRouted(slot: SlotName, upstreamApi: UpstreamApi, upstreamModel: string, upstreamUrl: string) {
      console.log(
        format(`routed slot=${slot} upstream_api=${upstreamApi} model=${upstreamModel} upstream=${upstreamUrl}`),
      );
    },
    upstreamFailed(status: number, upstreamUrl: string, detail?: string) {
      const suffix = detail ? ` body=${detail}` : "";
      console.error(format(`upstream_failed status=${status} upstream=${upstreamUrl}${suffix}`));
    },
    adapterFailed(slot: SlotName, message: string) {
      console.error(format(`adapter_failed slot=${slot} message=${message}`));
    },
    observeOpenAICache(inputTokens: number, cachedTokens: number) {
      const snapshot = cacheRateTracker.record({ inputTokens, cachedTokens });
      if (!snapshot) {
        return;
      }

      console.log(
        format(
          `openai_cache_observed input_tokens=${inputTokens} cached_tokens=${cachedTokens} request_rate=${formatPercent(snapshot.requestRate)} window_rate=${formatPercent(snapshot.windowRate)} total_input_tokens=${snapshot.inputTokens} total_cached_tokens=${snapshot.cachedTokens}`,
        ),
      );
    },
  };
}

function formatPercent(value: number | undefined): string {
  return `${(typeof value === "number" ? value : 0).toFixed(2)}%`;
}
