import type { Server } from "node:http";
import { loadConfig } from "../config/load-config.js";
import { LocalError, toLocalError } from "../errors/local-error.js";
import type { Logger } from "../logging/logger.js";
import { createLogger } from "../logging/logger.js";
import { createServer } from "../server/create-server.js";

export interface ServeOptions {
  configPath?: string;
  logger?: Logger;
}

export async function serve(options: ServeOptions): Promise<Server> {
  const logger = options.logger ?? createLogger();

  try {
    const config = await loadConfig(options.configPath);
    const server = createServer(config, logger);

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.server.port, config.server.host, () => {
        server.off("error", reject);
        resolve();
      });
    });

    logger.info(`server listening on http://${config.server.host}:${config.server.port}`);
    return server;
  } catch (error) {
    const localError = toLocalError(error);
    logger.error(localError.message);
    throw localError;
  }
}

export function parseServeConfigPath(args: string[]): string | undefined {
  const configIndex = args.indexOf("--config");
  if (configIndex === -1) {
    return undefined;
  }

  const value = args[configIndex + 1];
  if (!value || value.startsWith("-")) {
    throw new LocalError(500, "internal_server_error", "--config requires a file path");
  }

  return value;
}
