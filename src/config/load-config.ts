import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parse } from "yaml";
import { LocalError } from "../errors/local-error.js";
import type { LocalMixConfig } from "./types.js";
import { validateConfig } from "./validate-config.js";

export function resolveConfigPath(configPath?: string): string {
  if (configPath && configPath.trim()) {
    return resolve(configPath);
  }
  return resolve(process.cwd(), "local-mix.yaml");
}

export async function loadConfig(configPath?: string): Promise<LocalMixConfig> {
  const resolvedPath = resolveConfigPath(configPath);

  let content: string;
  try {
    content = await readFile(resolvedPath, "utf8");
  } catch {
    throw new LocalError(500, "internal_server_error", `config file not found: ${resolvedPath}`);
  }

  let parsed: unknown;
  try {
    parsed = parse(content);
  } catch {
    throw new LocalError(500, "internal_server_error", `config yaml parse failed: ${resolvedPath}`);
  }

  return validateConfig(parsed);
}
