import test from "node:test";
import assert from "node:assert/strict";
import { createLogger } from "../../src/logging/logger.js";

test("info 默认带服务生命周期缓存命中率前缀", () => {
  const logger = createLogger();
  const originalConsoleLog = console.log;
  const calls: string[] = [];

  console.log = (message?: unknown) => {
    calls.push(String(message));
  };

  try {
    logger.info("server listening on http://127.0.0.1:4318");
  } finally {
    console.log = originalConsoleLog;
  }

  assert.equal(calls.length, 1);
  assert.match(calls[0] ?? "", /^\[cache rate:0\.00%\] \[local-mix\] server listening on http:\/\/127\.0\.0\.1:4318$/);
});

test("observeOpenAICache 会累计服务生命周期缓存命中率", () => {
  const logger = createLogger();
  const originalConsoleLog = console.log;
  const calls: string[] = [];

  console.log = (message?: unknown) => {
    calls.push(String(message));
  };

  try {
    logger.observeOpenAICache(100, 25);
    logger.observeOpenAICache(100, 50);
    logger.requestRouted("sonnet", "openai_responses", "gpt-5.4", "https://right.codes/codex/v1/responses");
  } finally {
    console.log = originalConsoleLog;
  }

  assert.equal(calls.length, 3);
  assert.match(calls[0] ?? "", /^\[cache rate:25\.00%\] \[local-mix\] openai_cache_observed input_tokens=100 cached_tokens=25 request_rate=25\.00% window_rate=25\.00% total_input_tokens=100 total_cached_tokens=25$/);
  assert.match(calls[1] ?? "", /^\[cache rate:37\.50%\] \[local-mix\] openai_cache_observed input_tokens=100 cached_tokens=50 request_rate=50\.00% window_rate=37\.50% total_input_tokens=200 total_cached_tokens=75$/);
  assert.match(calls[2] ?? "", /^\[cache rate:37\.50%\] \[local-mix\] routed slot=sonnet upstream_api=openai_responses model=gpt-5\.4 upstream=https:\/\/right\.codes\/codex\/v1\/responses$/);
});

test("upstreamFailed 会把上游错误正文摘要输出到日志", () => {
  const logger = createLogger();
  const originalConsoleError = console.error;
  const calls: string[] = [];

  console.error = (message?: unknown) => {
    calls.push(String(message));
  };

  try {
    logger.upstreamFailed(
      520,
      "https://right.codes/codex/v1/responses",
      "{\"detail\":\"Unsupported parameter: metadata\"}",
    );
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(calls.length, 1);
  assert.match(calls[0] ?? "", /^\[cache rate:0\.00%\] \[local-mix\] upstream_failed status=520/);
  assert.match(calls[0] ?? "", /right\.codes\/codex\/v1\/responses/);
  assert.match(calls[0] ?? "", /Unsupported parameter: metadata/);
});
