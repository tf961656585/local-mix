import { createHash } from "node:crypto";

export function resolvePromptCacheKey(
  body: Record<string, unknown>,
  requestHeaders: Headers,
  upstreamModel: string,
): string | undefined {
  const sessionId = readSessionId(requestHeaders);
  if (sessionId) {
    return sessionId;
  }

  const cacheAnchor = collectCacheAnchor(body, upstreamModel);
  if (!cacheAnchor) {
    return undefined;
  }

  return `anthropic-cache:${upstreamModel}:${hashValue(cacheAnchor)}`;
}

function readSessionId(requestHeaders: Headers): string | undefined {
  const rawValue = requestHeaders.get("x-claude-code-session-id");
  if (typeof rawValue !== "string") {
    return undefined;
  }

  const sessionId = rawValue.trim();
  return sessionId || undefined;
}

function collectCacheAnchor(body: Record<string, unknown>, upstreamModel: string): string | undefined {
  const systemBlocks = collectCachedSystemBlocks(body.system);
  const messageBlocks = collectCachedMessageBlocks(body.messages);
  if (systemBlocks.length === 0 && messageBlocks.length === 0) {
    return undefined;
  }

  return stableStringify({
    upstreamModel,
    system: systemBlocks,
    messages: messageBlocks,
    tools: normalizeTools(body.tools),
    toolChoice: normalizeToolChoice(body.tool_choice),
  });
}

function collectCachedSystemBlocks(system: unknown): unknown[] {
  if (typeof system === "string") {
    return system.trim() ? [system] : [];
  }

  if (!Array.isArray(system)) {
    return [];
  }

  return system.flatMap((item) => {
    if (!isRecord(item) || item.type !== "text" || typeof item.text !== "string") {
      return [];
    }

    if (!hasEphemeralCacheControl(item)) {
      return [];
    }

    return [item.text];
  });
}

function collectCachedMessageBlocks(messages: unknown): unknown[] {
  if (!Array.isArray(messages)) {
    return [];
  }

  return messages.flatMap((message) => {
    if (!isRecord(message)) {
      return [];
    }

    const content = normalizeContent(message.content);
    const cachedBlocks = content.flatMap((block) => {
      if (!isRecord(block) || block.type !== "text" || typeof block.text !== "string") {
        return [];
      }

      if (!hasEphemeralCacheControl(block)) {
        return [];
      }

      return [block.text];
    });

    if (cachedBlocks.length === 0) {
      return [];
    }

    return [{
      role: typeof message.role === "string" ? message.role : "unknown",
      cachedBlocks,
    }];
  });
}

function normalizeTools(tools: unknown): unknown[] {
  if (!Array.isArray(tools)) {
    return [];
  }

  return tools.flatMap((tool) => {
    if (!isRecord(tool) || typeof tool.name !== "string") {
      return [];
    }

    return [{
      name: tool.name,
      description: typeof tool.description === "string" ? tool.description : "",
      input_schema: isRecord(tool.input_schema) ? sortValue(tool.input_schema) : undefined,
    }];
  });
}

function normalizeToolChoice(toolChoice: unknown): unknown {
  if (!isRecord(toolChoice) || typeof toolChoice.type !== "string") {
    return undefined;
  }

  return sortValue(toolChoice);
}

function normalizeContent(content: unknown): unknown[] {
  if (typeof content === "string") {
    return [{ type: "text", text: content }];
  }

  if (!Array.isArray(content)) {
    return [];
  }

  return content;
}

function hasEphemeralCacheControl(value: Record<string, unknown>): boolean {
  return isRecord(value.cache_control) && value.cache_control.type === "ephemeral";
}

function hashValue(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function stableStringify(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortValue(item));
  }

  if (!isRecord(value)) {
    return value;
  }

  return Object.keys(value)
    .sort()
    .reduce<Record<string, unknown>>((result, key) => {
      const nextValue = value[key];
      if (nextValue !== undefined) {
        result[key] = sortValue(nextValue);
      }
      return result;
    }, {});
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
