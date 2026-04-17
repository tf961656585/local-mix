import type { SessionState } from "./session-state.js";

export interface IncrementalResult {
  previousResponseId: string;
  incrementalInput: unknown[];
}

export function detectIncremental(
  newInput: unknown[],
  prevState: SessionState,
): IncrementalResult | null {
  const normalizedOutput = prevState.outputItems.map(normalizeOutputItem);
  const prevCombined = [...prevState.inputItems, ...normalizedOutput];

  if (newInput.length < prevCombined.length) {
    return null;
  }

  for (let i = 0; i < prevCombined.length; i++) {
    if (!itemsEqual(newInput[i], prevCombined[i])) {
      return null;
    }
  }

  const incrementalInput = newInput.slice(prevCombined.length);
  return {
    previousResponseId: prevState.responseId,
    incrementalInput,
  };
}

function normalizeOutputItem(item: unknown): unknown {
  if (!isRecord(item)) {
    return item;
  }

  if (item.type === "message") {
    return {
      type: "message",
      role: item.role,
      content: normalizeMessageContent(item.content),
    };
  }

  if (item.type === "function_call") {
    return {
      type: "function_call",
      call_id: item.call_id,
      name: item.name,
      arguments: item.arguments,
    };
  }

  if (item.type === "function_call_output") {
    return {
      type: "function_call_output",
      call_id: item.call_id,
      output: item.output,
    };
  }

  return item;
}

function normalizeMessageContent(content: unknown): unknown[] {
  if (!Array.isArray(content)) {
    return [];
  }

  return content.map((part: unknown) => {
    if (!isRecord(part)) {
      return part;
    }

    return {
      type: part.type,
      text: part.text,
    };
  });
}

function itemsEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
