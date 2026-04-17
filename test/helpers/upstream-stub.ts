import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

export type UpstreamHandler = (
  request: IncomingMessage,
  response: ServerResponse,
  bodyText: string,
) => void;

export interface UpstreamRequestRecord {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  bodyText: string;
}

export async function createUpstreamStub(handler: UpstreamHandler): Promise<{
  baseUrl: string;
  requests: UpstreamRequestRecord[];
  close: () => Promise<void>;
}> {
  const requests: UpstreamRequestRecord[] = [];

  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const bodyText = Buffer.concat(chunks).toString("utf8");

    requests.push({
      method: request.method ?? "",
      url: request.url ?? "",
      headers: request.headers,
      bodyText,
    });

    handler(request, response, bodyText);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("failed to get upstream address");
  }

  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      }),
  };
}
