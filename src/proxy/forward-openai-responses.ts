import { Readable } from "node:stream";
import type { ForwardMessagesInput } from "./forward-messages.js";
import { LocalError } from "../errors/local-error.js";
import { extractOpenAICacheUsage } from "./openai-responses/cache-usage.js";
import { createOpenAIStreamTranslator } from "./openai-responses/translate-stream.js";
import { translateAnthropicRequestToOpenAIResponses } from "./openai-responses/translate-request.js";
import { translateOpenAIResponseToAnthropicMessage } from "./openai-responses/translate-response.js";
import type { OpenAIResponsesRequest } from "./openai-responses/types.js";

export async function forwardOpenAIResponses(input: ForwardMessagesInput): Promise<void> {
  const slotConfig = input.config.slots[input.slot];
  const apiKey = process.env[slotConfig.api_key_env];
  if (!apiKey) {
    throw new LocalError(
      500,
      "internal_server_error",
      `missing upstream api key env: ${slotConfig.api_key_env}`,
    );
  }

  const upstreamUrl = new URL("responses", ensureBaseUrl(slotConfig.base_url)).toString();
  const upstreamBody = translateAnthropicRequestToOpenAIResponses(
    input.body,
    slotConfig.model,
    input.requestHeaders,
    slotConfig.openai_thinking_effort,
  );

  input.logger.requestRouted(input.slot, slotConfig.upstream_api, slotConfig.model, upstreamUrl);
  input.logger.info(formatUpstreamRequestLog(upstreamBody));

  const upstreamResponse = await fetch(upstreamUrl, {
    method: "POST",
    headers: buildOpenAIHeaders(apiKey, input.requestHeaders, upstreamBody),
    body: JSON.stringify(upstreamBody),
  });

  if (!upstreamResponse.ok) {
    const errorBody = await safeReadBody(upstreamResponse);
    input.logger.upstreamFailed(
      upstreamResponse.status,
      upstreamUrl,
      formatUpstreamErrorBody(errorBody.payload, errorBody.text),
    );
    writeOpenAIErrorAsAnthropic(input, upstreamResponse.status, errorBody);
    return;
  }

  if (upstreamBody.stream) {
    await forwardOpenAIStream(input, upstreamResponse);
    return;
  }

  const responseBody = await readSuccessfulJson(upstreamResponse);
  observeOpenAICache(input.logger, responseBody);
  const anthropicMessage = translateOpenAIResponseToAnthropicMessage(
    responseBody,
    readRequestModel(input.body),
  );

  input.response.statusCode = 200;
  input.response.setHeader("content-type", "application/json");
  input.response.end(JSON.stringify(anthropicMessage));
}

async function forwardOpenAIStream(
  input: ForwardMessagesInput,
  upstreamResponse: Response,
): Promise<void> {
  if (!upstreamResponse.body) {
    throw new LocalError(502, "internal_server_error", "openai stream body missing");
  }

  input.response.statusCode = 200;
  input.response.setHeader("content-type", "text/event-stream");
  input.response.setHeader("cache-control", "no-cache");
  input.response.setHeader("connection", "keep-alive");

  const translator = createOpenAIStreamTranslator(
    input.response,
    readRequestModel(input.body),
    (responsePayload) => {
      observeOpenAICache(input.logger, responsePayload);
    },
  );
  const { parseSseStream } = await import("./openai-responses/sse.js");

  try {
    await parseSseStream(Readable.fromWeb(upstreamResponse.body as never), async ({ event, data }) => {
      if (data === "[DONE]") {
        translator.handleEvent(event, "[DONE]");
        return;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(data);
      } catch {
        input.logger.adapterFailed(
          input.slot,
          `stream event not json: ${data.slice(0, 200)}`,
        );
        return;
      }

      translator.handleEvent(event, payload);
    });
    translator.finish();
  } catch (error) {
    input.logger.adapterFailed(
      input.slot,
      error instanceof Error ? error.message : "openai stream translation failed",
    );
    try {
      translator.finish();
    } catch {
      // finish 本身也可能失败，不再传播
    }
  }
}

function writeOpenAIErrorAsAnthropic(
  input: ForwardMessagesInput,
  upstreamStatus: number,
  errorBody: { payload: unknown; text: string | undefined },
): void {
  const { payload, text } = errorBody;
  const message = readErrorMessage(payload, text);
  input.response.statusCode = upstreamStatus;
  input.response.setHeader("content-type", "application/json");
  input.response.end(
    JSON.stringify({
      type: "error",
      error: {
        type: upstreamStatus >= 500 ? "internal_server_error" : "invalid_request_error",
        message,
      },
    }),
  );
}

async function readSuccessfulJson(response: Response): Promise<unknown> {
  const { payload } = await safeReadBody(response);
  if (payload !== undefined) {
    return payload;
  }

  throw new LocalError(502, "internal_server_error", "openai response body was not valid json");
}

async function safeReadBody(response: Response): Promise<{ payload: unknown; text: string | undefined }> {
  try {
    const text = await response.text();
    if (text.trim() === "") {
      return { payload: undefined, text: undefined };
    }

    try {
      return {
        payload: JSON.parse(text),
        text,
      };
    } catch {
      return {
        payload: undefined,
        text,
      };
    }
  } catch {
    return {
      payload: undefined,
      text: undefined,
    };
  }
}

function readErrorMessage(payload: unknown, text: string | undefined): string {
  if (
    payload &&
    typeof payload === "object" &&
    "error" in payload &&
    payload.error &&
    typeof payload.error === "object" &&
    "message" in payload.error &&
    typeof payload.error.message === "string"
  ) {
    return payload.error.message;
  }

  if (payload && typeof payload === "object" && "detail" in payload && typeof payload.detail === "string") {
    return payload.detail;
  }

  if (payload && typeof payload === "object" && "message" in payload && typeof payload.message === "string") {
    return payload.message;
  }

  if (payload && typeof payload === "object" && "error" in payload && typeof payload.error === "string") {
    return payload.error;
  }

  if (typeof text === "string" && text.trim() !== "") {
    return text;
  }

  return "openai upstream request failed";
}

function formatUpstreamErrorBody(payload: unknown, text: string | undefined): string | undefined {
  const rawBody = stringifyUpstreamBody(payload, text);
  if (!rawBody) {
    return undefined;
  }

  const compactBody = rawBody.replace(/\s+/g, " ").trim();
  if (!compactBody) {
    return undefined;
  }

  const maxLength = 600;
  if (compactBody.length <= maxLength) {
    return compactBody;
  }

  return `${compactBody.slice(0, maxLength)}...`;
}

function stringifyUpstreamBody(payload: unknown, text: string | undefined): string | undefined {
  if (payload !== undefined) {
    try {
      return JSON.stringify(payload);
    } catch {
      return readErrorMessage(payload, text);
    }
  }

  if (typeof text === "string" && text.trim() !== "") {
    return text;
  }

  return undefined;
}

export function formatUpstreamRequestLog(upstreamBody: OpenAIResponsesRequest): string {
  const promptCacheKey = typeof upstreamBody.prompt_cache_key === "string"
    ? upstreamBody.prompt_cache_key
    : undefined;
  const store = typeof upstreamBody.store === "boolean"
    ? String(upstreamBody.store)
    : "undefined";
  const inputItems = Array.isArray(upstreamBody.input) ? upstreamBody.input : [];
  const inputTypes = inputItems.map(readInputItemType);
  const instructions = typeof upstreamBody.instructions === "string"
    ? upstreamBody.instructions
    : undefined;
  const toolsCount = Array.isArray(upstreamBody.tools) ? upstreamBody.tools.length : 0;
  const previousResponseId = typeof upstreamBody.previous_response_id === "string"
    ? upstreamBody.previous_response_id
    : undefined;
  const includeCount = Array.isArray(upstreamBody.include) ? upstreamBody.include.length : 0;
  const clientMetadataKeys = isStringRecord(upstreamBody.client_metadata)
    ? Object.keys(upstreamBody.client_metadata).sort()
    : [];
  const reasoningEffort = isRecord(upstreamBody.reasoning) && typeof upstreamBody.reasoning.effort === "string"
    ? upstreamBody.reasoning.effort
    : undefined;

  const fields = [
    "upstream_request",
    promptCacheKey ? `prompt_cache_key=${promptCacheKey}` : undefined,
    `store=${store}`,
    `input_count=${inputItems.length}`,
    `input_types=[${inputTypes.join(",")}]`,
    instructions ? `instructions_preview=${JSON.stringify(instructions.slice(0, 200))}` : undefined,
    instructions ? `instructions_len=${instructions.length}` : undefined,
    `tools_count=${toolsCount}`,
    reasoningEffort ? `reasoning_effort=${reasoningEffort}` : undefined,
    includeCount > 0 ? `include_count=${includeCount}` : undefined,
    clientMetadataKeys.length > 0 ? `client_metadata_keys=[${clientMetadataKeys.join(",")}]` : undefined,
    previousResponseId ? `previous_response_id=${previousResponseId}` : undefined,
  ];

  return fields.filter((field): field is string => typeof field === "string").join(" ");
}

function readInputItemType(item: unknown): string {
  if (typeof item !== "object" || item === null) {
    return "unknown";
  }

  if ("type" in item && typeof item.type === "string" && item.type.trim() !== "") {
    return item.type;
  }

  return "unknown";
}

function buildOpenAIHeaders(
  apiKey: string,
  requestHeaders: Headers,
  upstreamBody: OpenAIResponsesRequest,
): Headers {
  const headers = new Headers();
  headers.set("authorization", `Bearer ${apiKey}`);
  headers.set("content-type", "application/json");
  headers.set("accept", upstreamBody.stream ? "text/event-stream" : "application/json");
  headers.set("originator", "local-mix");

  const userAgent = requestHeaders.get("user-agent");
  if (userAgent) {
    headers.set("user-agent", userAgent);
  }

  const sessionId = readSessionIdHeader(requestHeaders)
    ?? (typeof upstreamBody.prompt_cache_key === "string" ? upstreamBody.prompt_cache_key : undefined);
  if (sessionId) {
    headers.set("session_id", sessionId);
  }

  return headers;
}

function readRequestModel(body: Record<string, unknown>): string {
  if (typeof body.model !== "string" || body.model.trim() === "") {
    throw new LocalError(400, "invalid_request_error", "request model is required");
  }

  return body.model;
}

function ensureBaseUrl(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
}

function observeOpenAICache(inputLogger: ForwardMessagesInput["logger"], responseBody: unknown): void {
  const cacheUsage = extractOpenAICacheUsage(responseBody);
  if (!cacheUsage) {
    return;
  }

  inputLogger.observeOpenAICache(cacheUsage.inputTokens, cacheUsage.cachedTokens);
}

function readSessionIdHeader(requestHeaders: Headers): string | undefined {
  const rawValue = requestHeaders.get("x-claude-code-session-id");
  if (typeof rawValue !== "string") {
    return undefined;
  }

  const sessionId = rawValue.trim();
  return sessionId || undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!isRecord(value)) {
    return false;
  }

  return Object.values(value).every((item) => typeof item === "string");
}
