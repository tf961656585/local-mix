import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import { createHarness } from "../helpers/server-harness.js";
import { createUpstreamStub } from "../helpers/upstream-stub.js";

test("HEAD / 可被本地服务接住", async () => {
  const upstream = await createUpstreamStub((_req, res) => {
    res.statusCode = 200;
    res.end("ok");
  });
  const harness = await createHarness({ upstreamBaseUrl: upstream.baseUrl });

  const response = await fetch(`${harness.baseUrl}/`, { method: "HEAD" });
  assert.equal(response.status, 200);

  await harness.close();
  await upstream.close();
});

test("非流式请求会保留 query 并使用槽位环境变量作为上游 x-api-key", async () => {
  const upstream = await createUpstreamStub((_req, res) => {
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ok: true }));
  });
  const harness = await createHarness({ upstreamBaseUrl: upstream.baseUrl });

  const response = await fetch(`${harness.baseUrl}/v1/messages?beta=true`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": "local-inbound-key",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      messages: [{ role: "user", content: "hi" }],
      stream: false,
      thinking: { type: "enabled" },
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(upstream.requests.length, 1);
  assert.equal(upstream.requests[0]?.url, "/v1/messages?beta=true");

  const forwardedBody = JSON.parse(upstream.requests[0]!.bodyText) as Record<string, unknown>;
  assert.equal(forwardedBody.model, "upstream-sonnet-model");
  assert.deepEqual(forwardedBody.thinking, { type: "enabled" });
  assert.equal(
    upstream.requests[0]?.headers["x-api-key"],
    "upstream-sonnet-key",
  );

  await harness.close();
  await upstream.close();
});

test("上游错误会原样透传", async () => {
  const upstream = await createUpstreamStub((_req, res) => {
    res.statusCode = 429;
    res.setHeader("content-type", "application/json");
    res.setHeader("x-upstream-error", "true");
    res.end(JSON.stringify({ type: "error", error: { message: "rate limit" } }));
  });
  const harness = await createHarness({ upstreamBaseUrl: upstream.baseUrl });

  const response = await fetch(`${harness.baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer local-token",
    },
    body: JSON.stringify({
      model: "sonnet",
      messages: [{ role: "user", content: "test" }],
      stream: false,
    }),
  });

  assert.equal(response.status, 429);
  assert.equal(response.headers.get("x-upstream-error"), "true");
  const body = await response.json();
  assert.equal(body.error.message, "rate limit");

  await harness.close();
  await upstream.close();
});

test("流式响应可透传，且同路由非流式回退可继续成功", async () => {
  const upstream = await createUpstreamStub((_req, res, bodyText) => {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    if (parsed.stream === true) {
      res.statusCode = 200;
      res.setHeader("content-type", "text/event-stream");
      res.write("data: {\"type\":\"message_start\"}\n\n");
      res.end("data: [DONE]\n\n");
      return;
    }

    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "fallback-ok" }));
  });
  const harness = await createHarness({ upstreamBaseUrl: upstream.baseUrl });

  const streamResponse = await fetch(`${harness.baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "haiku",
      messages: [{ role: "user", content: "stream" }],
      stream: true,
    }),
  });
  assert.equal(streamResponse.status, 200);
  const streamText = await streamResponse.text();
  assert.match(streamText, /message_start/);

  const fallbackResponse = await fetch(`${harness.baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "haiku",
      messages: [{ role: "user", content: "fallback" }],
      stream: false,
    }),
  });
  assert.equal(fallbackResponse.status, 200);
  const fallbackBody = await fallbackResponse.json();
  assert.equal(fallbackBody.id, "fallback-ok");

  await harness.close();
  await upstream.close();
});

test("上游流中途断开时不再回写本地错误，服务可继续处理后续请求", async () => {
  const upstream = await createUpstreamStub((_req, res, bodyText) => {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    if (parsed.stream === true) {
      res.statusCode = 200;
      res.setHeader("content-type", "text/event-stream");
      res.write("data: {\"type\":\"message_start\"}\n\n");
      res.socket?.destroy(new Error("upstream stream interrupted"));
      return;
    }

    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "after-abort-ok" }));
  });
  const harness = await createHarness({ upstreamBaseUrl: upstream.baseUrl });

  try {
    const response = await fetch(`${harness.baseUrl}/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "haiku",
        messages: [{ role: "user", content: "stream-abort" }],
        stream: true,
      }),
    });
    await response.text();
  } catch {
    // 连接中断时客户端可能直接抛错；当前回归重点是服务不要被拖挂，后续请求仍可继续。
  }

  const fallbackResponse = await fetch(`${harness.baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "haiku",
      messages: [{ role: "user", content: "after-abort" }],
      stream: false,
    }),
  });
  assert.equal(fallbackResponse.status, 200);
  const fallbackBody = await fallbackResponse.json();
  assert.equal(fallbackBody.id, "after-abort-ok");

  await harness.close();
  await upstream.close();
});

test("压缩响应会以原始字节透传，客户端可正常解压", async () => {
  const upstream = await createUpstreamStub((_req, res) => {
    const payload = JSON.stringify({ id: "gzip-ok" });
    const compressed = gzipSync(Buffer.from(payload, "utf8"));

    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.setHeader("content-encoding", "gzip");
    res.setHeader("content-length", compressed.byteLength);
    res.end(compressed);
  });
  const harness = await createHarness({ upstreamBaseUrl: upstream.baseUrl });

  const response = await fetch(`${harness.baseUrl}/v1/messages?beta=true`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "sonnet",
      messages: [{ role: "user", content: "gzip" }],
      stream: false,
    }),
  });

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.id, "gzip-ok");

  await harness.close();
  await upstream.close();
});

test("未知模型不会再返回本地包装错误响应", async () => {
  const upstream = await createUpstreamStub((_req, res) => {
    res.statusCode = 200;
    res.end("ok");
  });
  const harness = await createHarness({ upstreamBaseUrl: upstream.baseUrl });

  const response = await fetch(`${harness.baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "unknown-model",
      messages: [],
      stream: false,
    }),
  });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.type, "invalid_request_error");

  await harness.close();
  await upstream.close();
});

test("openai_responses 非流式文本响应会翻回 Anthropic 消息", async () => {
  const upstream = await createUpstreamStub((_req, res, bodyText) => {
    const requestBody = JSON.parse(bodyText) as Record<string, unknown>;
    assert.equal(requestBody.model, "upstream-sonnet-model");
    assert.equal(requestBody.stream, false);
    assert.equal(requestBody.instructions, "system prompt");
    assert.equal((requestBody.input as Array<Record<string, unknown>>)[0]?.type, "message");

    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        id: "resp_123",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "hello from codex" }],
          },
        ],
        usage: {
          input_tokens: 11,
          output_tokens: 7,
        },
      }),
    );
  });
  const harness = await createHarness({
    upstreamBaseUrl: `${upstream.baseUrl}/v1`,
    slotApis: { sonnet: "openai_responses" },
  });

  const response = await fetch(`${harness.baseUrl}/v1/messages?beta=true`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer local-token",
    },
    body: JSON.stringify({
      model: "sonnet",
      system: [{ type: "text", text: "system prompt" }],
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      stream: false,
      thinking: { type: "enabled" },
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(upstream.requests[0]?.url, "/v1/responses");
  assert.match(String(upstream.requests[0]?.headers.authorization), /^Bearer upstream-sonnet-key$/);
  const body = await response.json();
  assert.equal(body.type, "message");
  assert.equal(body.model, "sonnet");
  assert.equal(body.content[0].type, "text");
  assert.equal(body.content[0].text, "hello from codex");
  assert.equal(body.usage.input_tokens, 11);

  await harness.close();
  await upstream.close();
});

test("openai_responses 不再向固定供应商发送 metadata", async () => {
  const upstream = await createUpstreamStub((_req, res, bodyText) => {
    const requestBody = JSON.parse(bodyText) as Record<string, unknown>;
    assert.equal("metadata" in requestBody, false);

    res.statusCode = 200;
    res.setHeader("content-type", "text/event-stream");
    res.write("event: response.created\n");
    res.write("data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_no_metadata\"}}\n\n");
    res.write("event: response.output_text.delta\n");
    res.write("data: {\"type\":\"response.output_text.delta\",\"item_id\":\"msg_1\",\"content_index\":0,\"delta\":\"ok\"}\n\n");
    res.write("event: response.output_text.done\n");
    res.write("data: {\"type\":\"response.output_text.done\",\"item_id\":\"msg_1\",\"content_index\":0}\n\n");
    res.write("event: response.completed\n");
    res.write("data: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_no_metadata\",\"output\":[{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"ok\"}]}]}}\n\n");
    res.end("data: [DONE]\n\n");
  });
  const harness = await createHarness({
    upstreamBaseUrl: `${upstream.baseUrl}/v1`,
    slotApis: { sonnet: "openai_responses" },
  });

  const response = await fetch(`${harness.baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "sonnet",
      metadata: { trace_id: "abc" },
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      stream: true,
    }),
  });

  assert.equal(response.status, 200);
  const body = await response.text();
  assert.match(body, /event: message_start/);

  await harness.close();
  await upstream.close();
});

test("openai_responses 上游 detail 错误会透传给 Claude Code", async () => {
  const upstream = await createUpstreamStub((_req, res) => {
    res.statusCode = 400;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ detail: "Unsupported parameter: metadata" }));
  });
  const harness = await createHarness({
    upstreamBaseUrl: `${upstream.baseUrl}/v1`,
    slotApis: { sonnet: "openai_responses" },
  });

  const response = await fetch(`${harness.baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "sonnet",
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      stream: true,
    }),
  });

  assert.equal(response.status, 400);
  const body = await response.json();
  assert.equal(body.error.message, "Unsupported parameter: metadata");

  await harness.close();
  await upstream.close();
});

test("openai_responses 会翻译工具声明、tool_result 与 tool_use 响应", async () => {
  const upstream = await createUpstreamStub((_req, res, bodyText) => {
    const requestBody = JSON.parse(bodyText) as Record<string, unknown>;
    const inputItems = requestBody.input as Array<Record<string, unknown>>;
    const tools = requestBody.tools as Array<Record<string, unknown>>;

    assert.equal(requestBody.tool_choice, "required");
    assert.equal(requestBody.parallel_tool_calls, false);
    assert.equal(tools[0]?.type, "function");
    assert.equal(tools[0]?.name, "exec_command");
    assert.equal(inputItems.some((item) => item.type === "function_call"), true);
    assert.equal(inputItems.some((item) => item.type === "function_call_output"), true);

    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        id: "resp_tool",
        output: [
          {
            type: "function_call",
            id: "fc_1",
            call_id: "toolu_123",
            name: "exec_command",
            arguments: "{\"cmd\":\"pwd\"}",
          },
        ],
      }),
    );
  });
  const harness = await createHarness({
    upstreamBaseUrl: `${upstream.baseUrl}/v1`,
    slotApis: { sonnet: "openai_responses" },
  });

  const response = await fetch(`${harness.baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-6",
      tools: [
        {
          name: "exec_command",
          description: "run shell command",
          input_schema: {
            type: "object",
            properties: {
              cmd: { type: "string" },
            },
            required: ["cmd"],
          },
        },
      ],
      tool_choice: {
        type: "any",
        disable_parallel_tool_use: true,
      },
      messages: [
        { role: "user", content: [{ type: "text", text: "run pwd" }] },
        {
          role: "assistant",
          content: [{ type: "tool_use", id: "toolu_prev", name: "exec_command", input: { cmd: "pwd" } }],
        },
        {
          role: "user",
          content: [{ type: "tool_result", tool_use_id: "toolu_prev", content: "ok" }],
        },
      ],
      stream: false,
    }),
  });

  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.content[0].type, "tool_use");
  assert.equal(body.content[0].id, "toolu_123");
  assert.equal(body.content[0].name, "exec_command");
  assert.deepEqual(body.content[0].input, { cmd: "pwd" });
  assert.equal(body.stop_reason, "tool_use");

  await harness.close();
  await upstream.close();
});

test("openai_responses 流式文本事件会翻成 Anthropic SSE，且后续非流式回退可继续成功", async () => {
  const upstream = await createUpstreamStub((_req, res, bodyText) => {
    const requestBody = JSON.parse(bodyText) as Record<string, unknown>;
    if (requestBody.stream === true) {
      res.statusCode = 200;
      res.setHeader("content-type", "text/event-stream");
      res.write("event: response.created\n");
      res.write("data: {\"type\":\"response.created\",\"response\":{\"id\":\"resp_stream_1\"}}\n\n");
      res.write("event: response.output_text.delta\n");
      res.write("data: {\"type\":\"response.output_text.delta\",\"item_id\":\"msg_1\",\"content_index\":0,\"delta\":\"hello \"}\n\n");
      res.write("event: response.output_text.delta\n");
      res.write("data: {\"type\":\"response.output_text.delta\",\"item_id\":\"msg_1\",\"content_index\":0,\"delta\":\"stream\"}\n\n");
      res.write("event: response.output_text.done\n");
      res.write("data: {\"type\":\"response.output_text.done\",\"item_id\":\"msg_1\",\"content_index\":0}\n\n");
      res.write("event: response.output_item.done\n");
      res.write("data: {\"type\":\"response.output_item.done\",\"item\":{\"id\":\"msg_1\",\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"hello stream\"}]}}\n\n");
      res.write("event: response.completed\n");
      res.write("data: {\"type\":\"response.completed\",\"response\":{\"id\":\"resp_stream_1\",\"output\":[{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"hello stream\"}]}],\"usage\":{\"output_tokens\":5}}}\n\n");
      res.end("data: [DONE]\n\n");
      return;
    }

    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.end(
      JSON.stringify({
        id: "resp_fallback",
        output: [
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: "fallback ok" }],
          },
        ],
      }),
    );
  });
  const harness = await createHarness({
    upstreamBaseUrl: `${upstream.baseUrl}/v1`,
    slotApis: { sonnet: "openai_responses" },
  });

  const streamResponse = await fetch(`${harness.baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "sonnet",
      messages: [{ role: "user", content: [{ type: "text", text: "stream" }] }],
      stream: true,
    }),
  });
  assert.equal(streamResponse.status, 200);
  const streamText = await streamResponse.text();
  assert.match(streamText, /event: message_start/);
  assert.match(streamText, /"type":"text_delta","text":"hello "/);
  assert.equal(streamText.match(/event: content_block_start/g)?.length, 1);
  assert.match(streamText, /event: message_stop/);

  const fallbackResponse = await fetch(`${harness.baseUrl}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "sonnet",
      messages: [{ role: "user", content: [{ type: "text", text: "fallback" }] }],
      stream: false,
    }),
  });
  assert.equal(fallbackResponse.status, 200);
  const fallbackBody = await fallbackResponse.json();
  assert.equal(fallbackBody.content[0].text, "fallback ok");

  await harness.close();
  await upstream.close();
});
