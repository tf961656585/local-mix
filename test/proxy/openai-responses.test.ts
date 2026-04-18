import test from "node:test";
import assert from "node:assert/strict";
import { extractOpenAICacheUsage } from "../../src/proxy/openai-responses/cache-usage.js";
import { detectIncremental } from "../../src/proxy/openai-responses/detect-incremental.js";
import { clearSessionState, getSessionState, saveSessionState } from "../../src/proxy/openai-responses/session-state.js";
import { formatUpstreamRequestLog } from "../../src/proxy/forward-openai-responses.js";
import { translateAnthropicRequestToOpenAIResponses } from "../../src/proxy/openai-responses/translate-request.js";
import { translateOpenAIResponseToAnthropicMessage } from "../../src/proxy/openai-responses/translate-response.js";

test("translateAnthropicRequestToOpenAIResponses 映射 system、messages、tools 与 tool_result", () => {
  const translated = translateAnthropicRequestToOpenAIResponses(
    {
      system: [{ type: "text", text: "system prompt" }],
      metadata: { trace_id: "abc" },
      max_tokens: 99,
      thinking: { type: "adaptive" },
      tools: [
        {
          name: "exec_command",
          description: "run shell command",
          input_schema: {
            type: "object",
            properties: {
              cmd: { type: "string" },
            },
          },
        },
      ],
      tool_choice: {
        type: "tool",
        name: "exec_command",
        disable_parallel_tool_use: true,
      },
      messages: [
        { role: "user", content: [{ type: "text", text: "hello" }] },
        { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "exec_command", input: { cmd: "pwd" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ok" }] },
      ],
      stream: true,
    },
    "gpt-5.2",
    new Headers({
      "x-claude-code-session-id": "session-123",
    }),
  );

  assert.equal(translated.model, "gpt-5.2");
  assert.equal(translated.instructions, "system prompt");
  assert.equal(translated.max_output_tokens, 99);
  assert.equal(translated.stream, true);
  assert.equal(translated.prompt_cache_key, "session-123");
  assert.deepEqual(translated.reasoning, { effort: "high" });
  assert.deepEqual(translated.include, ["reasoning.encrypted_content"]);
  assert.deepEqual(translated.client_metadata, {
    "x-local-mix-origin": "claude-code",
    "x-local-mix-adapter": "anthropic-openai-responses",
    "x-local-mix-session-id": "session-123",
    "x-local-mix-cache-key": "session-123",
  });
  assert.equal("metadata" in translated, false);
  assert.deepEqual(translated.tool_choice, { type: "function", name: "exec_command" });
  assert.equal(translated.parallel_tool_calls, false);
  assert.equal(translated.tools?.[0]?.type, "function");
  assert.equal((translated.input[1] as Record<string, unknown>).type, "function_call");
  assert.equal((translated.input[2] as Record<string, unknown>).type, "function_call_output");
});

test("translateAnthropicRequestToOpenAIResponses 在未显式指定 tool_choice 时补 Codex 风格默认值", () => {
  const translated = translateAnthropicRequestToOpenAIResponses(
    {
      messages: [
        { role: "user", content: [{ type: "text", text: "hello" }] },
      ],
      tools: [
        {
          name: "exec_command",
          input_schema: {
            type: "object",
            properties: {
              cmd: { type: "string" },
            },
          },
        },
      ],
      stream: true,
    },
    "gpt-5.4",
    new Headers(),
  );

  assert.equal(translated.tool_choice, "auto");
  assert.equal(translated.parallel_tool_calls, true);
  assert.deepEqual(translated.client_metadata, {
    "x-local-mix-origin": "claude-code",
    "x-local-mix-adapter": "anthropic-openai-responses",
  });
});

test("translateAnthropicRequestToOpenAIResponses 使用配置的 thinking_effort", () => {
  const translated = translateAnthropicRequestToOpenAIResponses(
    {
      messages: [
        { role: "user", content: [{ type: "text", text: "hello" }] },
      ],
      thinking: { type: "adaptive" },
      stream: true,
    },
    "gpt-5.4",
    new Headers(),
    "medium",
  );

  assert.deepEqual(translated.reasoning, { effort: "medium" });
});

test("translateAnthropicRequestToOpenAIResponses 支持 low effort", () => {
  const translated = translateAnthropicRequestToOpenAIResponses(
    {
      messages: [
        { role: "user", content: [{ type: "text", text: "hello" }] },
      ],
      thinking: { type: "adaptive" },
      stream: true,
    },
    "gpt-5.4",
    new Headers(),
    "low",
  );

  assert.deepEqual(translated.reasoning, { effort: "low" });
});

test("translateAnthropicRequestToOpenAIResponses 在 thinking 禁用时不设置 reasoning 忽略 thinkingEffort", () => {
  const translated = translateAnthropicRequestToOpenAIResponses(
    {
      messages: [
        { role: "user", content: [{ type: "text", text: "hello" }] },
      ],
      stream: true,
    },
    "gpt-5.4",
    new Headers(),
    "medium",
  );

  assert.equal(translated.reasoning, undefined);
});

test("translateAnthropicRequestToOpenAIResponses 可基于 cache_control 生成降级缓存键", () => {
  const buildRequest = (volatileTail: string) => translateAnthropicRequestToOpenAIResponses(
    {
      system: [{ type: "text", text: "stable system", cache_control: { type: "ephemeral" } }],
      tools: [
        {
          name: "exec_command",
          description: "run shell command",
          input_schema: {
            type: "object",
            properties: {
              cmd: { type: "string" },
            },
          },
        },
      ],
      tool_choice: {
        type: "auto",
        disable_parallel_tool_use: false,
      },
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "stable user context", cache_control: { type: "ephemeral" } },
            { type: "text", text: volatileTail },
          ],
        },
      ],
      stream: true,
    },
    "gpt-5.4-mini",
    new Headers(),
  );

  const translatedA = buildRequest("volatile tail A");
  const translatedB = buildRequest("volatile tail B");

  assert.match(
    translatedA.prompt_cache_key ?? "",
    /^anthropic-cache:gpt-5\.4-mini:[0-9a-f]{64}$/,
  );
  assert.equal(translatedA.prompt_cache_key, translatedB.prompt_cache_key);
});

test("formatUpstreamRequestLog 输出上游请求结构摘要", () => {
  const logLine = formatUpstreamRequestLog({
    model: "gpt-5.4",
    stream: true,
    prompt_cache_key: "cache-key-123",
    store: true,
    input: [
      { type: "message" },
      { type: "function_call" },
      { type: "function_call_output" },
    ],
    instructions: "a".repeat(210),
    tools: [
      {
        type: "function",
        name: "lookup_weather",
        description: "Look up the weather for a city.",
        strict: true,
        parameters: { type: "object", properties: {} },
      },
      {
        type: "function",
        name: "lookup_time",
        description: "Look up the local time for a city.",
        strict: true,
        parameters: { type: "object", properties: {} },
      },
    ],
    reasoning: { effort: "high" },
    include: ["reasoning.encrypted_content"],
    client_metadata: {
      "x-local-mix-adapter": "anthropic-openai-responses",
      "x-local-mix-origin": "claude-code",
    },
    previous_response_id: "resp_123",
  });

  assert.match(logLine, /^upstream_request /);
  assert.match(logLine, /prompt_cache_key=cache-key-123/);
  assert.match(logLine, /store=true/);
  assert.match(logLine, /input_count=3/);
  assert.match(logLine, /input_types=\[message,function_call,function_call_output\]/);
  assert.match(logLine, /instructions_preview="a{200}"/);
  assert.match(logLine, /instructions_len=210/);
  assert.match(logLine, /tools_count=2/);
  assert.match(logLine, /reasoning_effort=high/);
  assert.match(logLine, /include_count=1/);
  assert.match(logLine, /client_metadata_keys=\[x-local-mix-adapter,x-local-mix-origin\]/);
  assert.match(logLine, /previous_response_id=resp_123/);
});

test("translateOpenAIResponseToAnthropicMessage 映射文本与 tool_use", () => {
  const translated = translateOpenAIResponseToAnthropicMessage(
    {
      id: "resp_1",
      output: [
        {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "hello" }],
        },
        {
          type: "function_call",
          id: "fc_1",
          call_id: "toolu_1",
          name: "exec_command",
          arguments: "{\"cmd\":\"pwd\"}",
        },
      ],
      usage: {
        input_tokens: 12,
        output_tokens: 5,
      },
    },
    "sonnet",
  );

  assert.equal(translated.id, "resp_1");
  assert.equal(translated.model, "sonnet");
  assert.equal(translated.content[0]?.type, "text");
  assert.equal(translated.content[1]?.type, "tool_use");
  assert.equal(translated.stop_reason, "tool_use");
  assert.deepEqual(translated.usage, {
    input_tokens: 12,
    output_tokens: 5,
  });
});

test("extractOpenAICacheUsage 优先读取 input_tokens_details.cached_tokens", () => {
  const usage = extractOpenAICacheUsage({
    usage: {
      input_tokens: 200,
      input_tokens_details: {
        cached_tokens: 80,
      },
    },
  });

  assert.deepEqual(usage, {
    inputTokens: 200,
    cachedTokens: 80,
  });
});

test("extractOpenAICacheUsage 可回退读取 prompt_tokens_details.cached_tokens", () => {
  const usage = extractOpenAICacheUsage({
    usage: {
      prompt_tokens: 120,
      prompt_tokens_details: {
        cached_tokens: 30,
      },
    },
  });

  assert.deepEqual(usage, {
    inputTokens: 120,
    cachedTokens: 30,
  });
});

// --- session-state ---

test("session-state 保存和读取", () => {
  const sessionId = `test-session-${Date.now()}`;
  assert.equal(getSessionState(sessionId), undefined);

  saveSessionState(sessionId, {
    responseId: "resp_1",
    inputItems: [{ type: "message", role: "user", content: [] }],
    outputItems: [],
  });

  const state = getSessionState(sessionId);
  assert.equal(state?.responseId, "resp_1");
  clearSessionState(sessionId);
  assert.equal(getSessionState(sessionId), undefined);
});

// --- detect-incremental ---

test("detectIncremental 前缀匹配时提取增量 items", () => {
  const prevState = {
    responseId: "resp_1",
    inputItems: [
      { type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] },
    ],
    outputItems: [
      {
        type: "message",
        id: "msg_xxx",
        status: "completed",
        role: "assistant",
        content: [{ type: "output_text", text: "Hi there" }],
      },
    ],
  };

  const newInput = [
    { type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] },
    { type: "message", role: "assistant", content: [{ type: "output_text", text: "Hi there" }] },
    { type: "message", role: "user", content: [{ type: "input_text", text: "how are you" }] },
  ];

  const result = detectIncremental(newInput, prevState);
  assert.notEqual(result, null);
  assert.equal(result!.previousResponseId, "resp_1");
  assert.equal(result!.incrementalInput.length, 1);
  assert.deepEqual(result!.incrementalInput[0], {
    type: "message",
    role: "user",
    content: [{ type: "input_text", text: "how are you" }],
  });
});

test("detectIncremental 前缀不匹配时返回 null", () => {
  const prevState = {
    responseId: "resp_1",
    inputItems: [
      { type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] },
    ],
    outputItems: [],
  };

  const newInput = [
    { type: "message", role: "user", content: [{ type: "input_text", text: "different" }] },
  ];

  assert.equal(detectIncremental(newInput, prevState), null);
});

test("detectIncremental 归一化 function_call output item", () => {
  const prevState = {
    responseId: "resp_1",
    inputItems: [
      { type: "message", role: "user", content: [{ type: "input_text", text: "run ls" }] },
    ],
    outputItems: [
      {
        type: "function_call",
        id: "fc_xxx",
        call_id: "toolu_1",
        name: "bash",
        arguments: "{\"cmd\":\"ls\"}",
      },
    ],
  };

  const newInput = [
    { type: "message", role: "user", content: [{ type: "input_text", text: "run ls" }] },
    {
      type: "function_call",
      call_id: "toolu_1",
      name: "bash",
      arguments: "{\"cmd\":\"ls\"}",
    },
    {
      type: "function_call_output",
      call_id: "toolu_1",
      output: "file1.txt\nfile2.txt",
    },
  ];

  const result = detectIncremental(newInput, prevState);
  assert.notEqual(result, null);
  assert.equal(result!.previousResponseId, "resp_1");
  assert.equal(result!.incrementalInput.length, 1);
  assert.equal((result!.incrementalInput[0] as Record<string, unknown>).type, "function_call_output");
});

test("detectIncremental 新 input 长度不足时返回 null", () => {
  const prevState = {
    responseId: "resp_1",
    inputItems: [
      { type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] },
      { type: "message", role: "user", content: [{ type: "input_text", text: "world" }] },
    ],
    outputItems: [],
  };

  const newInput = [
    { type: "message", role: "user", content: [{ type: "input_text", text: "hello" }] },
  ];

  assert.equal(detectIncremental(newInput, prevState), null);
});
