import test from "node:test";
import assert from "node:assert/strict";
import { buildUpstreamRequest } from "../../src/proxy/build-upstream-request.js";
import type { LocalMixConfig } from "../../src/config/types.js";

const config: LocalMixConfig = {
  server: {
    host: "127.0.0.1",
    port: 4318,
  },
  slots: {
    opus: {
      upstream_api: "anthropic_messages",
      base_url: "https://api.z.ai/api/anthropic",
      model: "GLM-5.1",
      api_key_env: "TEST_OPUS_API_KEY",
    },
    sonnet: {
      upstream_api: "openai_responses",
      base_url: "https://example.com/o2a",
      model: "gpt-5.4",
      api_key_env: "TEST_SONNET_API_KEY",
    },
    haiku: {
      upstream_api: "anthropic_messages",
      base_url: "https://example.com/o2a",
      model: "gpt-5.4-mini",
      api_key_env: "TEST_HAIKU_API_KEY",
    },
  },
};

test("preserves base url path prefix when forwarding messages", () => {
  process.env.TEST_OPUS_API_KEY = "test-key";

  const upstreamRequest = buildUpstreamRequest({
    config,
    slot: "opus",
    requestPathWithQuery: "/v1/messages?beta=true",
    body: {
      model: "claude-opus-4-1",
      stream: true,
    },
    headers: new Headers({
      accept: "application/json",
      "content-type": "application/json",
    }),
  });

  assert.equal(upstreamRequest.url, "https://api.z.ai/api/anthropic/v1/messages?beta=true");
});

test("keeps plain host base urls working", () => {
  process.env.TEST_HAIKU_API_KEY = "test-key";

  const upstreamRequest = buildUpstreamRequest({
    config,
    slot: "haiku",
    requestPathWithQuery: "/v1/messages?beta=true",
    body: {
      model: "claude-haiku-4-5",
      stream: false,
    },
    headers: new Headers(),
  });

  assert.equal(upstreamRequest.url, "https://example.com/o2a/v1/messages?beta=true");
});
