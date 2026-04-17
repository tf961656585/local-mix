import type { ServerResponse } from "node:http";

export function handleRootHead(response: ServerResponse): void {
  response.statusCode = 200;
  response.end();
}
