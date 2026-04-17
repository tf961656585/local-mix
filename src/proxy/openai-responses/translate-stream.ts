import type { ServerResponse } from "node:http";
import { LocalError } from "../../errors/local-error.js";
import type { AnthropicContentBlock } from "./types.js";
import { determineStopReason, extractAnthropicContent, extractUsage } from "./translate-response.js";

interface StreamState {
  started: boolean;
  finished: boolean;
  requestModel: string;
  responseId: string;
  nextContentIndex: number;
  blocks: Map<string, number>;
  openBlocks: Set<number>;
  emittedContent: AnthropicContentBlock[];
  outputItems: Map<string, { type: string; callId?: string; name?: string }>;
  finalResponse?: Record<string, unknown>;
}

export function createOpenAIStreamTranslator(
  response: ServerResponse,
  requestModel: string,
  onResponseCompleted?: (responsePayload: Record<string, unknown>) => void,
) {
  const state: StreamState = {
    started: false,
    finished: false,
    requestModel,
    responseId: "openai-response",
    nextContentIndex: 0,
    blocks: new Map(),
    openBlocks: new Set(),
    emittedContent: [],
    outputItems: new Map(),
  };

  return {
    handleEvent,
    finish,
  };

  function handleEvent(eventName: string | undefined, payload: unknown): void {
    if (payload === "[DONE]") {
      finish();
      return;
    }

    if (!isRecord(payload)) {
      throw new LocalError(502, "internal_server_error", "openai stream event must be object");
    }

    const type = typeof payload.type === "string" ? payload.type : eventName;
    if (type === "response.created" || type === "response.in_progress") {
      const responsePayload = readResponsePayload(payload);
      if (responsePayload && typeof responsePayload.id === "string") {
        state.responseId = responsePayload.id;
      }
      return;
    }

    if (type === "response.output_item.added" || type === "response.output_item.done") {
      const item = readOutputItem(payload);
      if (!item) {
        return;
      }

      if (typeof item.id === "string") {
        state.outputItems.set(item.id, {
          type: typeof item.type === "string" ? item.type : "unknown",
          callId: typeof item.call_id === "string" ? item.call_id : undefined,
          name: typeof item.name === "string" ? item.name : undefined,
        });
      }

      if (type === "response.output_item.done") {
        emitCompletedItem(item);
      }
      return;
    }

    if (type === "response.output_text.delta") {
      ensureStarted();
      const blockKey = readTextBlockKey(payload);
      const contentIndex = ensureTextBlockStarted(blockKey);
      const delta = requireString(payload.delta, "response.output_text.delta.delta");
      writeSse(response, "content_block_delta", {
        type: "content_block_delta",
        index: contentIndex,
        delta: {
          type: "text_delta",
          text: delta,
        },
      });
      return;
    }

    if (type === "response.output_text.done") {
      ensureStarted();
      const blockKey = readTextBlockKey(payload);
      const text = typeof payload.text === "string" ? payload.text : "";
      if (!state.blocks.has(blockKey) && text) {
        const contentIndex = ensureTextBlockStarted(blockKey);
        writeSse(response, "content_block_delta", {
          type: "content_block_delta",
          index: contentIndex,
          delta: {
            type: "text_delta",
            text,
          },
        });
      }
      stopBlock(blockKey);
      return;
    }

    if (type === "response.function_call_arguments.delta") {
      ensureStarted();
      const itemId = requireString(payload.item_id, "response.function_call_arguments.delta.item_id");
      const meta = state.outputItems.get(itemId);
      const toolUseId = meta?.callId ?? (typeof payload.call_id === "string" ? payload.call_id : itemId);
      const toolName = meta?.name ?? requireString(payload.name, "response.function_call_arguments.delta.name");
      const contentIndex = ensureToolBlockStarted(itemId, toolUseId, toolName);

      writeSse(response, "content_block_delta", {
        type: "content_block_delta",
        index: contentIndex,
        delta: {
          type: "input_json_delta",
          partial_json: requireString(payload.delta, "response.function_call_arguments.delta.delta"),
        },
      });
      return;
    }

    if (type === "response.function_call_arguments.done") {
      ensureStarted();
      const itemId = requireString(payload.item_id, "response.function_call_arguments.done.item_id");
      if (!state.blocks.has(itemId)) {
        const meta = state.outputItems.get(itemId);
        const toolUseId = meta?.callId ?? (typeof payload.call_id === "string" ? payload.call_id : itemId);
        const toolName = meta?.name ?? requireString(payload.name, "response.function_call_arguments.done.name");
        const contentIndex = ensureToolBlockStarted(itemId, toolUseId, toolName);
        const argumentsValue = typeof payload.arguments === "string" ? payload.arguments : "";
        if (argumentsValue) {
          writeSse(response, "content_block_delta", {
            type: "content_block_delta",
            index: contentIndex,
            delta: {
              type: "input_json_delta",
              partial_json: argumentsValue,
            },
          });
        }
      }
      stopBlock(itemId);
      return;
    }

    if (type === "response.completed") {
      const responsePayload = readResponsePayload(payload) ?? payload;
      if (typeof responsePayload.id === "string") {
        state.responseId = responsePayload.id;
      }
      state.finalResponse = responsePayload;
      onResponseCompleted?.(responsePayload);

      if (!state.started) {
        emitCompletedResponse(responsePayload);
      }

      finish();
      return;
    }

    if (type === "response.failed" || type === "error") {
      const message = readErrorMessage(payload);
      throw new LocalError(502, "internal_server_error", message);
    }
  }

  function finish(): void {
    if (state.finished) {
      return;
    }

    for (const blockKey of Array.from(state.blocks.keys())) {
      stopBlock(blockKey);
    }

    const finalResponse = state.finalResponse;
    const usage = finalResponse ? extractUsage(finalResponse) : { input_tokens: 0, output_tokens: 0 };
    const stopReason = finalResponse
      ? determineStopReason(finalResponse, finalResponse ? extractAnthropicContent(finalResponse) : state.emittedContent)
      : determineStopReasonFromContent(state.emittedContent);

    if (!state.started) {
      ensureStarted();
    }

    writeSse(response, "message_delta", {
      type: "message_delta",
      delta: {
        stop_reason: stopReason,
        stop_sequence: null,
      },
      usage: {
        output_tokens: usage.output_tokens,
      },
    });
    writeSse(response, "message_stop", {
      type: "message_stop",
    });
    response.end();
    state.finished = true;
  }

  function ensureStarted(): void {
    if (state.started) {
      return;
    }

    writeSse(response, "message_start", {
      type: "message_start",
      message: {
        id: state.responseId,
        type: "message",
        role: "assistant",
        model: state.requestModel,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: 0,
          output_tokens: 0,
        },
      },
    });
    state.started = true;
  }

  function ensureTextBlockStarted(blockKey: string): number {
    const existing = state.blocks.get(blockKey);
    if (existing !== undefined) {
      return existing;
    }

    const contentIndex = state.nextContentIndex++;
    state.blocks.set(blockKey, contentIndex);
    state.openBlocks.add(contentIndex);
    state.emittedContent.push({
      type: "text",
      text: "",
    });

    writeSse(response, "content_block_start", {
      type: "content_block_start",
      index: contentIndex,
      content_block: {
        type: "text",
        text: "",
      },
    });

    return contentIndex;
  }

  function ensureToolBlockStarted(itemId: string, toolUseId: string, toolName: string): number {
    const existing = state.blocks.get(itemId);
    if (existing !== undefined) {
      return existing;
    }

    const contentIndex = state.nextContentIndex++;
    state.blocks.set(itemId, contentIndex);
    state.openBlocks.add(contentIndex);
    state.emittedContent.push({
      type: "tool_use",
      id: toolUseId,
      name: toolName,
      input: {},
    });

    writeSse(response, "content_block_start", {
      type: "content_block_start",
      index: contentIndex,
      content_block: {
        type: "tool_use",
        id: toolUseId,
        name: toolName,
        input: {},
      },
    });

    return contentIndex;
  }

  function stopBlock(blockKey: string): void {
    const contentIndex = state.blocks.get(blockKey);
    if (contentIndex === undefined || !state.openBlocks.has(contentIndex)) {
      return;
    }

    writeSse(response, "content_block_stop", {
      type: "content_block_stop",
      index: contentIndex,
    });
    state.openBlocks.delete(contentIndex);
  }

  function emitCompletedItem(item: Record<string, unknown>): void {
    const itemId = typeof item.id === "string" ? item.id : undefined;
    if (itemId && hasStartedBlockForItem(itemId)) {
      return;
    }

    if (item.type === "message") {
      const parts = Array.isArray(item.content) ? item.content : [];
      for (const part of parts) {
        if (!isRecord(part) || part.type !== "output_text" || typeof part.text !== "string") {
          continue;
        }

        ensureStarted();
        const blockKey = `message:${state.nextContentIndex}`;
        const contentIndex = ensureTextBlockStarted(blockKey);
        writeSse(response, "content_block_delta", {
          type: "content_block_delta",
          index: contentIndex,
          delta: {
            type: "text_delta",
            text: part.text,
          },
        });
        stopBlock(blockKey);
      }
      return;
    }

    if (item.type === "function_call") {
      ensureStarted();
      const emittedItemId = itemId ?? `function:${state.nextContentIndex}`;
      const contentIndex = ensureToolBlockStarted(
        emittedItemId,
        typeof item.call_id === "string" ? item.call_id : emittedItemId,
        requireString(item.name, "function_call.name"),
      );
      const argumentsValue = typeof item.arguments === "string" ? item.arguments : "";
      if (argumentsValue) {
        writeSse(response, "content_block_delta", {
          type: "content_block_delta",
          index: contentIndex,
          delta: {
            type: "input_json_delta",
            partial_json: argumentsValue,
          },
        });
      }
      stopBlock(emittedItemId);
    }
  }

  function hasStartedBlockForItem(itemId: string): boolean {
    if (state.blocks.has(itemId)) {
      return true;
    }

    for (const blockKey of state.blocks.keys()) {
      if (blockKey.startsWith(`${itemId}:`)) {
        return true;
      }
    }

    return false;
  }

  function emitCompletedResponse(responsePayload: Record<string, unknown>): void {
    const content = extractAnthropicContent(responsePayload);
    if (content.length === 0) {
      throw new LocalError(502, "internal_server_error", "openai stream completed without mappable output");
    }

    ensureStarted();

    for (const block of content) {
      if (block.type === "text") {
        const blockKey = `message:${state.nextContentIndex}`;
        const contentIndex = ensureTextBlockStarted(blockKey);
        writeSse(response, "content_block_delta", {
          type: "content_block_delta",
          index: contentIndex,
          delta: {
            type: "text_delta",
            text: block.text,
          },
        });
        stopBlock(blockKey);
        continue;
      }

      const blockKey = `tool:${block.id}`;
      const contentIndex = ensureToolBlockStarted(blockKey, block.id, block.name);
      writeSse(response, "content_block_delta", {
        type: "content_block_delta",
        index: contentIndex,
        delta: {
          type: "input_json_delta",
          partial_json: JSON.stringify(block.input),
        },
      });
      stopBlock(blockKey);
    }

    state.emittedContent = content;
  }
}

function determineStopReasonFromContent(content: AnthropicContentBlock[]): "end_turn" | "tool_use" {
  return content.some((item) => item.type === "tool_use") ? "tool_use" : "end_turn";
}

function readTextBlockKey(payload: Record<string, unknown>): string {
  const itemId = typeof payload.item_id === "string" ? payload.item_id : "message";
  const contentIndex = typeof payload.content_index === "number" ? payload.content_index : 0;
  return `${itemId}:${contentIndex}`;
}

function readResponsePayload(payload: Record<string, unknown>): Record<string, unknown> | undefined {
  if (isRecord(payload.response)) {
    return payload.response;
  }

  return undefined;
}

function readOutputItem(payload: Record<string, unknown>): Record<string, unknown> | undefined {
  if (isRecord(payload.item)) {
    return payload.item;
  }

  if (isRecord(payload.output_item)) {
    return payload.output_item;
  }

  return undefined;
}

function readErrorMessage(payload: Record<string, unknown>): string {
  if (isRecord(payload.error) && typeof payload.error.message === "string") {
    return payload.error.message;
  }

  if (typeof payload.detail === "string") {
    return payload.detail;
  }

  if (typeof payload.message === "string") {
    return payload.message;
  }

  return "openai stream failed";
}

function requireString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new LocalError(502, "internal_server_error", `missing ${fieldName}`);
  }

  return value;
}

function writeSse(response: ServerResponse, event: string, data: Record<string, unknown>): void {
  response.write(`event: ${event}\n`);
  response.write(`data: ${JSON.stringify(data)}\n\n`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
