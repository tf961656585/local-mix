import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, resolveConfigPath } from "../../src/config/load-config.js";

test("resolveConfigPath 使用默认路径", () => {
  const path = resolveConfigPath();
  assert.equal(path, join(process.cwd(), "local-mix.yaml"));
});

test("loadConfig 可读取并校验合法配置", async () => {
  const dir = await mkdtemp(join(tmpdir(), "local-mix-config-"));
  const configPath = join(dir, "local-mix.yaml");

  await writeFile(
    configPath,
    `server:\n  host: 127.0.0.1\n  port: 4321\nslots:\n  opus:\n    upstream_api: anthropic_messages\n    base_url: http://a.example.com\n    model: a\n    api_key_env: KEY_A\n  sonnet:\n    upstream_api: openai_responses\n    base_url: http://b.example.com\n    model: b\n    api_key_env: KEY_B\n  haiku:\n    upstream_api: anthropic_messages\n    base_url: http://c.example.com\n    model: c\n    api_key_env: KEY_C\n`,
    "utf8",
  );

  const config = await loadConfig(configPath);
  assert.equal(config.server.port, 4321);
  assert.equal(config.slots.opus.model, "a");
  assert.equal(config.slots.sonnet.upstream_api, "openai_responses");

  await rm(dir, { recursive: true, force: true });
});

test("loadConfig 在文件缺失时抛错", async () => {
  await assert.rejects(() => loadConfig("/tmp/not-exists-local-mix.yaml"));
});

test("loadConfig 在 upstream_api 非法时抛错", async () => {
  const dir = await mkdtemp(join(tmpdir(), "local-mix-config-"));
  const configPath = join(dir, "local-mix.yaml");

  await writeFile(
    configPath,
    `server:\n  host: 127.0.0.1\n  port: 4321\nslots:\n  opus:\n    upstream_api: anthropic_messages\n    base_url: http://a.example.com\n    model: a\n    api_key_env: KEY_A\n  sonnet:\n    upstream_api: invalid_api\n    base_url: http://b.example.com\n    model: b\n    api_key_env: KEY_B\n  haiku:\n    upstream_api: anthropic_messages\n    base_url: http://c.example.com\n    model: c\n    api_key_env: KEY_C\n`,
    "utf8",
  );

  await assert.rejects(() => loadConfig(configPath));
  await rm(dir, { recursive: true, force: true });
});

test("loadConfig 接受 openai_thinking_effort 可选字段", async () => {
  const dir = await mkdtemp(join(tmpdir(), "local-mix-config-"));
  const configPath = join(dir, "local-mix.yaml");

  await writeFile(
    configPath,
    `server:\n  host: 127.0.0.1\n  port: 4321\nslots:\n  opus:\n    upstream_api: anthropic_messages\n    base_url: http://a.example.com\n    model: a\n    api_key_env: KEY_A\n  sonnet:\n    upstream_api: openai_responses\n    base_url: http://b.example.com\n    model: b\n    api_key_env: KEY_B\n    openai_thinking_effort: medium\n  haiku:\n    upstream_api: anthropic_messages\n    base_url: http://c.example.com\n    model: c\n    api_key_env: KEY_C\n`,
    "utf8",
  );

  const config = await loadConfig(configPath);
  assert.equal(config.slots.sonnet.openai_thinking_effort, "medium");
  assert.equal(config.slots.opus.openai_thinking_effort, undefined);

  await rm(dir, { recursive: true, force: true });
});

test("loadConfig 在 openai_thinking_effort 非法时抛错", async () => {
  const dir = await mkdtemp(join(tmpdir(), "local-mix-config-"));
  const configPath = join(dir, "local-mix.yaml");

  await writeFile(
    configPath,
    `server:\n  host: 127.0.0.1\n  port: 4321\nslots:\n  opus:\n    upstream_api: anthropic_messages\n    base_url: http://a.example.com\n    model: a\n    api_key_env: KEY_A\n  sonnet:\n    upstream_api: openai_responses\n    base_url: http://b.example.com\n    model: b\n    api_key_env: KEY_B\n    openai_thinking_effort: extreme\n  haiku:\n    upstream_api: anthropic_messages\n    base_url: http://c.example.com\n    model: c\n    api_key_env: KEY_C\n`,
    "utf8",
  );

  await assert.rejects(() => loadConfig(configPath));
  await rm(dir, { recursive: true, force: true });
});
