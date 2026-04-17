import type { IncomingMessage } from "node:http";
import { pipeline } from "node:stream/promises";
import type { ForwardMessagesInput } from "./forward-messages.js";
import { buildUpstreamRequest } from "./build-upstream-request.js";
import { openUpstreamResponse } from "./open-upstream-response.js";

export async function forwardAnthropicMessages(input: ForwardMessagesInput): Promise<void> {
  const upstreamRequest = buildUpstreamRequest({
    config: input.config,
    slot: input.slot,
    requestPathWithQuery: input.requestPathWithQuery,
    body: input.body,
    headers: input.requestHeaders,
  });

  const slotConfig = input.config.slots[input.slot];
  input.logger.requestRouted(
    input.slot,
    slotConfig.upstream_api,
    slotConfig.model,
    upstreamRequest.url,
  );

  const upstreamResponse = await openUpstreamResponse(upstreamRequest);

  if (!isSuccessfulStatus(upstreamResponse.statusCode)) {
    input.logger.upstreamFailed(upstreamResponse.statusCode ?? 502, upstreamRequest.url);
  }

  input.response.statusCode = upstreamResponse.statusCode ?? 502;
  copyResponseHeaders(upstreamResponse, input.response);

  await pipeline(upstreamResponse, input.response);
}

function copyResponseHeaders(upstreamResponse: IncomingMessage, response: ForwardMessagesInput["response"]): void {
  for (const [key, value] of Object.entries(upstreamResponse.headers)) {
    if (value === undefined) {
      continue;
    }

    response.setHeader(key, value);
  }
}

function isSuccessfulStatus(statusCode: number | undefined): boolean {
  if (statusCode === undefined) {
    return false;
  }

  return statusCode >= 200 && statusCode < 300;
}
