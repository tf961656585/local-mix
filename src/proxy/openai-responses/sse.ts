export interface ParsedSseEvent {
  event?: string;
  data: string;
}

export async function parseSseStream(
  stream: NodeJS.ReadableStream,
  onEvent: (event: ParsedSseEvent) => Promise<void> | void,
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";

  for await (const chunk of stream) {
    buffer += decoder.decode(chunk as Buffer, { stream: true });

    let boundaryIndex = buffer.indexOf("\n\n");
    while (boundaryIndex !== -1) {
      const rawEvent = buffer.slice(0, boundaryIndex);
      buffer = buffer.slice(boundaryIndex + 2);
      const parsed = parseEventBlock(rawEvent);
      if (parsed) {
        await onEvent(parsed);
      }
      boundaryIndex = buffer.indexOf("\n\n");
    }
  }

  buffer += decoder.decode();
  const trailing = parseEventBlock(buffer);
  if (trailing) {
    await onEvent(trailing);
  }
}

function parseEventBlock(rawEvent: string): ParsedSseEvent | null {
  const normalized = rawEvent.replace(/\r/g, "").trim();
  if (!normalized) {
    return null;
  }

  let eventName: string | undefined;
  const dataLines: string[] = [];

  for (const line of normalized.split("\n")) {
    if (line.startsWith(":")) {
      continue;
    }
    if (line.startsWith("event:")) {
      eventName = line.slice("event:".length).trim();
      continue;
    }
    if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).trim());
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  return {
    event: eventName,
    data: dataLines.join("\n"),
  };
}
