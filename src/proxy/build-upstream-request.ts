import { LocalError } from "../errors/local-error.js";
import type { SlotName } from "../domain/slot.js";
import type { LocalMixConfig } from "../config/types.js";

export interface BuildUpstreamRequestInput {
  config: LocalMixConfig;
  slot: SlotName;
  requestPathWithQuery: string;
  body: Record<string, unknown>;
  headers: Headers;
}

export interface UpstreamRequest {
  url: string;
  init: RequestInit;
}

export function buildUpstreamRequest(input: BuildUpstreamRequestInput): UpstreamRequest {
  const slotConfig = input.config.slots[input.slot];
  const apiKey = process.env[slotConfig.api_key_env];
  if (!apiKey) {
    throw new LocalError(
      500,
      "internal_server_error",
      `missing upstream api key env: ${slotConfig.api_key_env}`,
    );
  }

  const upstreamUrl = new URL(
    normalizeRequestPath(input.requestPathWithQuery),
    ensureBaseUrl(slotConfig.base_url),
  );

  const upstreamHeaders = new Headers();
  copyHeaderIfPresent(input.headers, upstreamHeaders, "accept");
  copyHeaderIfPresent(input.headers, upstreamHeaders, "content-type");
  copyHeaderIfPresent(input.headers, upstreamHeaders, "anthropic-version");
  copyHeaderIfPresent(input.headers, upstreamHeaders, "anthropic-beta");
  copyHeaderIfPresent(input.headers, upstreamHeaders, "user-agent");
  upstreamHeaders.set("x-api-key", apiKey);

  const upstreamBody = {
    ...input.body,
    model: slotConfig.model,
  };

  return {
    url: upstreamUrl.toString(),
    init: {
      method: "POST",
      headers: upstreamHeaders,
      body: JSON.stringify(upstreamBody),
    },
  };
}

function ensureBaseUrl(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
}

function normalizeRequestPath(requestPathWithQuery: string): string {
  return requestPathWithQuery.replace(/^\/+/, "");
}

function copyHeaderIfPresent(source: Headers, target: Headers, key: string): void {
  const value = source.get(key);
  if (value) {
    target.set(key, value);
  }
}
