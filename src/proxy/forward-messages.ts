import type { ServerResponse } from "node:http";
import type { Logger } from "../logging/logger.js";
import type { LocalMixConfig } from "../config/types.js";
import type { SlotName } from "../domain/slot.js";
import { forwardAnthropicMessages } from "./forward-anthropic-messages.js";
import { forwardOpenAIResponses } from "./forward-openai-responses.js";

export interface ForwardMessagesInput {
  config: LocalMixConfig;
  slot: SlotName;
  requestPathWithQuery: string;
  body: Record<string, unknown>;
  requestHeaders: Headers;
  response: ServerResponse;
  logger: Logger;
}

export async function forwardMessages(input: ForwardMessagesInput): Promise<void> {
  const slotConfig = input.config.slots[input.slot];
  if (slotConfig.upstream_api === "anthropic_messages") {
    await forwardAnthropicMessages(input);
    return;
  }

  if (slotConfig.upstream_api === "openai_responses") {
    await forwardOpenAIResponses(input);
    return;
  }

  const unreachable: never = slotConfig.upstream_api;
  throw new Error(`unsupported upstream api: ${unreachable}`);
}
