import type { SlotName } from "../domain/slot.js";

export interface ServerConfig {
  host: string;
  port: number;
}

export type UpstreamApi = "anthropic_messages" | "openai_responses";

export type OpenAIThinkingEffort = "low" | "medium" | "high";

export interface SlotConfig {
  upstream_api: UpstreamApi;
  base_url: string;
  model: string;
  api_key_env: string;
  openai_thinking_effort?: OpenAIThinkingEffort;
}

export interface LocalMixConfig {
  server: ServerConfig;
  slots: Record<SlotName, SlotConfig>;
}
