import { SLOT_NAMES, type SlotName } from "../domain/slot.js";
import { LocalError } from "../errors/local-error.js";
import type {
  LocalMixConfig,
  OpenAIThinkingEffort,
  ServerConfig,
  SlotConfig,
  UpstreamApi,
} from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function requireNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new LocalError(500, "internal_server_error", `invalid config field: ${fieldName}`);
  }
  return value;
}

function parsePort(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > 65535) {
    throw new LocalError(500, "internal_server_error", "invalid config field: server.port");
  }
  return value;
}

function parseServerConfig(input: unknown): ServerConfig {
  if (!isRecord(input)) {
    throw new LocalError(500, "internal_server_error", "invalid config field: server");
  }

  return {
    host: requireNonEmptyString(input.host, "server.host"),
    port: parsePort(input.port),
  };
}

function parseUpstreamApi(value: unknown, slot: SlotName): UpstreamApi {
  if (value === "anthropic_messages" || value === "openai_responses") {
    return value;
  }

  throw new LocalError(
    500,
    "internal_server_error",
    `invalid config field: slots.${slot}.upstream_api`,
  );
}

function parseOpenAIThinkingEffort(
  value: unknown,
  slot: SlotName,
): OpenAIThinkingEffort | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (value === "low" || value === "medium" || value === "high") {
    return value;
  }

  throw new LocalError(
    500,
    "internal_server_error",
    `invalid config field: slots.${slot}.openai_thinking_effort (allowed: low, medium, high)`,
  );
}

function parseSlotConfig(input: unknown, slot: SlotName): SlotConfig {
  if (!isRecord(input)) {
    throw new LocalError(500, "internal_server_error", `invalid config field: slots.${slot}`);
  }

  return {
    upstream_api: parseUpstreamApi(input.upstream_api, slot),
    base_url: requireNonEmptyString(input.base_url, `slots.${slot}.base_url`),
    model: requireNonEmptyString(input.model, `slots.${slot}.model`),
    api_key_env: requireNonEmptyString(input.api_key_env, `slots.${slot}.api_key_env`),
    openai_thinking_effort: parseOpenAIThinkingEffort(input.openai_thinking_effort, slot),
  };
}

export function validateConfig(input: unknown): LocalMixConfig {
  if (!isRecord(input)) {
    throw new LocalError(500, "internal_server_error", "invalid config root");
  }

  if (!isRecord(input.slots)) {
    throw new LocalError(500, "internal_server_error", "invalid config field: slots");
  }

  const slots = {} as Record<SlotName, SlotConfig>;
  for (const slot of SLOT_NAMES) {
    slots[slot] = parseSlotConfig(input.slots[slot], slot);
  }

  return {
    server: parseServerConfig(input.server),
    slots,
  };
}
