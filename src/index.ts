#!/usr/bin/env node
import { parseServeConfigPath, serve } from "./cli/serve.js";

async function main(): Promise<void> {
  const [, , command, ...restArgs] = process.argv;

  if (command !== "serve") {
    console.error("usage: local-mix serve [--config <path>]");
    process.exitCode = 1;
    return;
  }

  const configPath = parseServeConfigPath(restArgs);
  try {
    await serve({ configPath });
  } catch {
    process.exitCode = 1;
  }
}

await main();
