import { LocalError } from "../../errors/local-error.js";
import { resolvePromptCacheKey } from "./prompt-cache-key.js";
import type {
  OpenAIResponsesReasoning,
  OpenAIResponsesRequest,
  OpenAIResponsesTool,
  OpenAIResponsesToolChoice,
} from "./types.js";

export function translateAnthropicRequestToOpenAIResponses(
  body: Record<string, unknown>,
  upstreamModel: string,
  requestHeaders: Headers,
  thinkingEffort?: "low" | "medium" | "high",
): OpenAIResponsesRequest {
  const request: OpenAIResponsesRequest = {
    model: upstreamModel,
    input: translateMessages(body.messages),
    stream: body.stream === true,
    store: false,
  };

  const instructions = translateSystem(body.system);
  if (instructions) {
    request.instructions = instructions;
  }

  const promptCacheKey = resolvePromptCacheKey(body, requestHeaders, upstreamModel);
  if (promptCacheKey) {
    request.prompt_cache_key = promptCacheKey;
  }

  const clientMetadata = buildClientMetadata(requestHeaders, promptCacheKey);
  if (clientMetadata) {
    request.client_metadata = clientMetadata;
  }

  const tools = translateTools(body.tools);
  if (tools.length > 0) {
    request.tools = tools;
  }

  const toolChoice = translateToolChoice(body.tool_choice);
  if (toolChoice.tool_choice !== undefined) {
    request.tool_choice = toolChoice.tool_choice;
  } else if (tools.length > 0) {
    request.tool_choice = "auto";
  }
  if (toolChoice.parallel_tool_calls !== undefined) {
    request.parallel_tool_calls = toolChoice.parallel_tool_calls;
  } else if (tools.length > 0) {
    request.parallel_tool_calls = true;
  }

  const reasoning = translateThinking(body.thinking, thinkingEffort);
  if (reasoning) {
    request.reasoning = reasoning;
    request.include = ["reasoning.encrypted_content"];
  }

  if (typeof body.max_tokens === "number" && Number.isInteger(body.max_tokens) && body.max_tokens > 0) {
    request.max_output_tokens = body.max_tokens;
  }

  return request;
}

function translateMessages(messages: unknown): unknown[] {
  if (!Array.isArray(messages)) {
    throw new LocalError(400, "invalid_request_error", "messages must be array");
  }

  const inputItems: unknown[] = [];
  for (const message of messages) {
    if (!isRecord(message)) {
      throw new LocalError(400, "invalid_request_error", "message item must be object");
    }

    const role = normalizeMessageRole(message.role);
    const contentBlocks = normalizeContentBlocks(message.content);
    const textParts: Array<{ type: string; text: string }> = [];

    for (const block of contentBlocks) {
      if (typeof block === "string") {
        textParts.push({ type: role === "assistant" ? "output_text" : "input_text", text: block });
        continue;
      }

      if (!isRecord(block) || typeof block.type !== "string") {
        throw new LocalError(400, "invalid_request_error", "message content block must be object");
      }

      if (block.type === "text") {
        textParts.push({ type: role === "assistant" ? "output_text" : "input_text", text: requireString(block.text, "message content text") });
        continue;
      }

      if (role === "assistant" && block.type === "tool_use") {
        flushTextMessage(inputItems, role, textParts);
        inputItems.push({
          type: "function_call",
          call_id: requireString(block.id, "tool_use.id"),
          name: requireString(block.name, "tool_use.name"),
          arguments: JSON.stringify(normalizeToolInput(block.input)),
        });
        continue;
      }

      if (role === "user" && block.type === "tool_result") {
        flushTextMessage(inputItems, role, textParts);
        inputItems.push({
          type: "function_call_output",
          call_id: requireString(block.tool_use_id, "tool_result.tool_use_id"),
          output: stringifyToolResult(block.content),
        });
        continue;
      }

      throw new LocalError(
        400,
        "invalid_request_error",
        `unsupported message content block: ${block.type}`,
      );
    }

    flushTextMessage(inputItems, role, textParts);
  }

  return inputItems;
}

function flushTextMessage(
  inputItems: unknown[],
  role: "user" | "assistant",
  textParts: Array<{ type: string; text: string }>,
): void {
  if (textParts.length === 0) {
    return;
  }

  inputItems.push({
    type: "message",
    role,
    content: textParts.splice(0, textParts.length),
  });
}

function normalizeMessageRole(role: unknown): "user" | "assistant" {
  if (role === "user" || role === "assistant") {
    return role;
  }

  throw new LocalError(400, "invalid_request_error", "unsupported message role");
}

function normalizeContentBlocks(content: unknown): unknown[] {
  if (typeof content === "string") {
    return [content];
  }

  if (!Array.isArray(content)) {
    throw new LocalError(400, "invalid_request_error", "message content must be string or array");
  }

  return content;
}

function translateSystem(system: unknown): string | undefined {
  if (system === undefined) {
    return undefined;
  }

  if (typeof system === "string") {
    return stripBillingHeader(system).trim() || undefined;
  }

  if (!Array.isArray(system)) {
    throw new LocalError(400, "invalid_request_error", "system must be string or array");
  }

  const parts: string[] = [];
  for (const item of system) {
    if (!isRecord(item) || item.type !== "text") {
      throw new LocalError(400, "invalid_request_error", "unsupported system content block");
    }
    parts.push(requireString(item.text, "system text"));
  }

  const instructions = stripBillingHeader(parts.join("\n\n")).trim();
  return instructions || undefined;
}

function stripBillingHeader(text: string): string {
  return text.replace(/^x-anthropic-billing-header:.*\n?/i, "");
}

function translateTools(tools: unknown): OpenAIResponsesTool[] {
  if (tools === undefined) {
    return [];
  }

  if (!Array.isArray(tools)) {
    throw new LocalError(400, "invalid_request_error", "tools must be array");
  }

  return tools.map((tool) => {
    if (!isRecord(tool)) {
      throw new LocalError(400, "invalid_request_error", "tool must be object");
    }

    return {
      type: "function",
      name: requireString(tool.name, "tool.name"),
      description: typeof tool.description === "string" ? tool.description : "",
      strict: false,
      parameters: isRecord(tool.input_schema) ? tool.input_schema : {
        type: "object",
        properties: {},
      },
    };
  });
}

function translateToolChoice(toolChoice: unknown): {
  tool_choice?: OpenAIResponsesToolChoice;
  parallel_tool_calls?: boolean;
} {
  if (toolChoice === undefined) {
    return {};
  }

  if (!isRecord(toolChoice) || typeof toolChoice.type !== "string") {
    throw new LocalError(400, "invalid_request_error", "tool_choice must be object");
  }

  if (toolChoice.type === "auto") {
    return {
      tool_choice: "auto",
      parallel_tool_calls:
        typeof toolChoice.disable_parallel_tool_use === "boolean"
          ? !toolChoice.disable_parallel_tool_use
          : undefined,
    };
  }

  if (toolChoice.type === "any") {
    return {
      tool_choice: "required",
      parallel_tool_calls:
        typeof toolChoice.disable_parallel_tool_use === "boolean"
          ? !toolChoice.disable_parallel_tool_use
          : undefined,
    };
  }

  if (toolChoice.type === "tool") {
    return {
      tool_choice: {
        type: "function",
        name: requireString(toolChoice.name, "tool_choice.name"),
      },
      parallel_tool_calls:
        typeof toolChoice.disable_parallel_tool_use === "boolean"
          ? !toolChoice.disable_parallel_tool_use
          : undefined,
    };
  }

  throw new LocalError(400, "invalid_request_error", "unsupported tool_choice type");
}

function translateThinking(
  thinking: unknown,
  thinkingEffort?: "low" | "medium" | "high",
): OpenAIResponsesReasoning | undefined {
  if (thinking === undefined || thinking === null || thinking === false) {
    return undefined;
  }

  if (isRecord(thinking) && thinking.type === "disabled") {
    return undefined;
  }

  return {
    effort: thinkingEffort ?? "high",
  };
}

function buildClientMetadata(
  requestHeaders: Headers,
  promptCacheKey: string | undefined,
): Record<string, string> | undefined {
  const metadata: Record<string, string> = {
    "x-local-mix-origin": "claude-code",
    "x-local-mix-adapter": "anthropic-openai-responses",
  };

  const sessionId = readSessionId(requestHeaders);
  if (sessionId) {
    metadata["x-local-mix-session-id"] = sessionId;
  }

  if (promptCacheKey) {
    metadata["x-local-mix-cache-key"] = promptCacheKey;
  }

  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

function readSessionId(requestHeaders: Headers): string | undefined {
  const rawValue = requestHeaders.get("x-claude-code-session-id");
  if (typeof rawValue !== "string") {
    return undefined;
  }

  const sessionId = rawValue.trim();
  return sessionId || undefined;
}

function stringifyToolResult(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    const textParts: string[] = [];
    for (const item of content) {
      if (typeof item === "string") {
        textParts.push(item);
        continue;
      }

      if (isRecord(item) && item.type === "text" && typeof item.text === "string") {
        textParts.push(item.text);
        continue;
      }

      return JSON.stringify(content);
    }

    return textParts.join("\n");
  }

  if (content === undefined) {
    return "";
  }

  return JSON.stringify(content);
}

function normalizeToolInput(input: unknown): Record<string, unknown> {
  if (!isRecord(input)) {
    return {};
  }

  return input;
}

function requireString(value: unknown, fieldName: string): string {
  if (typeof value !== "string") {
    throw new LocalError(400, "invalid_request_error", `invalid ${fieldName}`);
  }

  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
