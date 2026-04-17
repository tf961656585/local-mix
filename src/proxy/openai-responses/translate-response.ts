import { LocalError } from "../../errors/local-error.js";
import type { AnthropicContentBlock, AnthropicMessageResponse } from "./types.js";

export function translateOpenAIResponseToAnthropicMessage(
  responseBody: unknown,
  requestModel: string,
): AnthropicMessageResponse {
  if (!isRecord(responseBody)) {
    throw new LocalError(502, "internal_server_error", "openai response body must be object");
  }

  const content = extractAnthropicContent(responseBody);
  if (content.length === 0) {
    throw new LocalError(502, "internal_server_error", "openai response had no mappable output");
  }

  return {
    id: typeof responseBody.id === "string" ? responseBody.id : "openai-response",
    type: "message",
    role: "assistant",
    model: requestModel,
    content,
    stop_reason: determineStopReason(responseBody, content),
    stop_sequence: null,
    usage: extractUsage(responseBody),
  };
}

export function extractAnthropicContent(responseBody: Record<string, unknown>): AnthropicContentBlock[] {
  const content: AnthropicContentBlock[] = [];
  const output = Array.isArray(responseBody.output) ? responseBody.output : [];

  for (const item of output) {
    if (!isRecord(item) || typeof item.type !== "string") {
      continue;
    }

    if (item.type === "message") {
      const parts = Array.isArray(item.content) ? item.content : [];
      for (const part of parts) {
        if (!isRecord(part) || typeof part.type !== "string") {
          continue;
        }

        if (part.type === "output_text" && typeof part.text === "string") {
          content.push({ type: "text", text: part.text });
        }
      }

      continue;
    }

    if (item.type === "function_call") {
      content.push({
        type: "tool_use",
        id: typeof item.call_id === "string" ? item.call_id : typeof item.id === "string" ? item.id : "tool-call",
        name: requireString(item.name, "function_call.name"),
        input: parseToolInput(item.arguments),
      });
    }
  }

  const outputText = typeof responseBody.output_text === "string" ? responseBody.output_text : undefined;
  if (content.length === 0 && outputText) {
    content.push({ type: "text", text: outputText });
  }

  return content;
}

export function determineStopReason(
  responseBody: Record<string, unknown>,
  content: AnthropicContentBlock[],
): AnthropicMessageResponse["stop_reason"] {
  if (content.some((item) => item.type === "tool_use")) {
    return "tool_use";
  }

  if (
    isRecord(responseBody.incomplete_details) &&
    responseBody.incomplete_details.reason === "max_output_tokens"
  ) {
    return "max_tokens";
  }

  return "end_turn";
}

export function extractUsage(responseBody: Record<string, unknown>): AnthropicMessageResponse["usage"] {
  if (!isRecord(responseBody.usage)) {
    return {
      input_tokens: 0,
      output_tokens: 0,
    };
  }

  return {
    input_tokens: readTokenCount(responseBody.usage.input_tokens, responseBody.usage.prompt_tokens),
    output_tokens: readTokenCount(responseBody.usage.output_tokens, responseBody.usage.completion_tokens),
  };
}

function parseToolInput(argumentsValue: unknown): Record<string, unknown> {
  if (typeof argumentsValue !== "string" || argumentsValue.trim() === "") {
    return {};
  }

  try {
    const parsed = JSON.parse(argumentsValue) as unknown;
    if (isRecord(parsed)) {
      return parsed;
    }
  } catch {
    throw new LocalError(502, "internal_server_error", "openai tool arguments were not valid json");
  }

  throw new LocalError(502, "internal_server_error", "openai tool arguments must decode to object");
}

function readTokenCount(primary: unknown, fallback: unknown): number {
  if (typeof primary === "number" && Number.isFinite(primary)) {
    return primary;
  }

  if (typeof fallback === "number" && Number.isFinite(fallback)) {
    return fallback;
  }

  return 0;
}

function requireString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new LocalError(502, "internal_server_error", `missing ${fieldName}`);
  }

  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
