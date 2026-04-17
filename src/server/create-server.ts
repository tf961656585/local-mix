import { createServer as createHttpServer, type Server } from "node:http";
import type { LocalMixConfig } from "../config/types.js";
import { toLocalError, writeLocalError } from "../errors/local-error.js";
import type { Logger } from "../logging/logger.js";
import { handleMessagesRoute } from "./routes/messages.js";
import { handleRootHead } from "./routes/root.js";

export function createServer(config: LocalMixConfig, logger: Logger): Server {
  return createHttpServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");

    if (request.method === "HEAD" && url.pathname === "/") {
      handleRootHead(response);
      return;
    }

    if (request.method === "POST" && url.pathname === "/v1/messages") {
      void handleMessagesRoute(request, response, config, logger).catch((error: unknown) => {
        const localError = toLocalError(error);
        logger.error(`messages route aborted: ${localError.message}`);

        if (response.headersSent || response.writableEnded) {
          response.destroy(localError);
          return;
        }

        writeLocalError(response, localError);
      });
      return;
    }

    response.statusCode = 404;
    response.end();
  });
}
