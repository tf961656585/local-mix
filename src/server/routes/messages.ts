import type { IncomingMessage, ServerResponse } from "node:http";
import type { LocalMixConfig } from "../../config/types.js";
import { resolveSlot } from "../../domain/resolve-slot.js";
import { LocalError } from "../../errors/local-error.js";
import type { Logger } from "../../logging/logger.js";
import { forwardMessages } from "../../proxy/forward-messages.js";

export async function handleMessagesRoute(
  request: IncomingMessage,
  response: ServerResponse,
  config: LocalMixConfig,
  logger: Logger,
): Promise<void> {
  const body = await readJsonBody(request);
  const slot = resolveSlot(body.model);
  if (!slot) {
    throw new LocalError(400, "invalid_request_error", "unknown model for fixed slots");
  }

  const requestPathWithQuery = request.url ?? "/v1/messages";
  const requestHeaders = toHeaders(request);

  await forwardMessages({
    config,
    slot,
    requestPathWithQuery,
    body,
    requestHeaders,
    response,
    logger,
  });
}

async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    throw new LocalError(400, "invalid_request_error", "request body is required");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new LocalError(400, "invalid_request_error", "invalid json body");
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new LocalError(400, "invalid_request_error", "request body must be object");
  }

  return parsed as Record<string, unknown>;
}

function toHeaders(request: IncomingMessage): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === "string") {
      headers.set(key, value);
      continue;
    }
    if (Array.isArray(value)) {
      headers.set(key, value.join(", "));
    }
  }
  return headers;
}
