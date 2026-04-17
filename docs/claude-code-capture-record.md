# Claude Code And Codex Capture Record

## 文档定位

本文档是 `Claude Code` 与 `Codex` 输入面的抓样分析记录。

它用于支持开发实现与排障时快速查看真实输入特征，不替代设计主口径。

涉及职责、边界、配置与默认实现时，仍以以下主文档为准:

- `docs/rules-and-boundaries.md`
- `docs/configuration.md`
- `docs/implementation-baseline.md`
- `docs/openai-responses-adapter-spec.md`

## 记录范围

本记录只覆盖一次最小本地抓样中确认到的稳定开发依赖信息:

1. `Claude Code -> local server` 的入口形态
2. `Codex -> /v1/responses` 的请求形态
3. 两条链路中的流式优先行为
4. 标准工具与附加字段的存在情况
5. 对本地适配设计有影响的差异点

## 原始材料

本次抓样的脱敏原始文件已收入仓库:

- `docs/captures/2026-04-16/claude-and-codex.redacted.jsonl`

## 抓样环境

1. `Claude Code` 版本: `2.1.101`
2. `Codex` 版本: `0.120.0`
3. 抓样方式: 让本地捕获服务接住 `Claude Code` 与 `Codex` 的真实请求，并记录实际输入
4. 抓样目标: 为本地 OpenAI `Responses` 适配设计确定最小输入面与兼容边界

抓样方法见 `docs/capture-method.md`。

## 观察结论

### 1. Claude Code 本地入口探测

`Claude Code` 在主请求前会先发送 `HEAD /` 探测请求。

这意味着本地代理不能只实现业务主路由，还需要接住这一类轻量入口探测。

### 2. Claude Code 主请求路径

最小主请求命中的是:

`POST /v1/messages?beta=true`

这说明:

1. 主调用入口至少要覆盖 `/v1/messages`。
2. 本地入口不能因为内部选路而丢弃原请求 query。
3. `beta=true` 这类 Anthropic 入口 query 属于本地入口兼容边界的一部分。

### 3. 请求模型名形态

即使 CLI 侧使用的是 `sonnet` 这类短别名，发给本地入口的真实 `model` 也可能已经是完整 family 模型名，例如:

`claude-sonnet-4-6`

这意味着本地代理不能把“请求体里必须直接出现 `opus`、`sonnet`、`haiku`”当成唯一输入假设。

### 4. 请求体不只包含 messages

抓样中，主请求体除 `messages` 外，还出现了以下协议内字段:

1. `system`
2. `metadata`
3. `max_tokens`
4. `thinking`
5. `context_management`
6. `stream`

因此，本地入口实现不能收缩成只认识 `messages` 的简化转发器。

### 5. Claude Code 默认先走流式

抓样中默认主链是流式请求，即请求体会带 `stream: true`。

### 6. Claude Code 的流式失败回退

本次抓样里，捕获服务对第一次流式请求人为返回失败。随后观察到:

1. `Claude Code` 会先重试一次同样的流式请求。
2. 之后会在同一路由下再尝试一次非流式请求。

这说明 `Claude Code` 具备非流式回退行为。

但当前设计阶段已经收口为“只以流式主链作为实现目标”，因此这条观察当前只保留为输入面事实，不再直接外推为本轮实现闭环要求。

### 7. Claude Code 来路认证头有两种常见形式

抓样确认了两种常见来路认证形式:

1. `Authorization: Bearer ...`
2. `x-api-key: ...`

这两种头部都出现在 `Claude Code -> local server` 的访问链路中。

### 8. Codex 命中的是真实 OpenAI Responses 路径

`Codex` 在本次抓样中命中的是:

`POST /v1/responses`

本次样本里没有观察到额外 query。

### 9. Codex 请求体不是 Anthropic messages 形态

`Codex` 请求体顶层字段至少包含:

1. `model`
2. `instructions`
3. `input`
4. `tools`
5. `tool_choice`
6. `parallel_tool_calls`
7. `reasoning`
8. `stream`
9. `include`
10. `prompt_cache_key`
11. `text`
12. `client_metadata`

这说明 `Codex` 侧真实依赖的是 OpenAI `Responses` 形态，而不是 Anthropic `messages` 形态。

### 10. Codex 也是流式优先

本次抓样中，`Codex` 请求体默认带 `stream: true`。

需要注意:

1. 本次捕获服务返回的是普通 JSON，而不是 OpenAI 流式事件流。
2. 因此 `Codex` 出现了多次重试。
3. 这些重试只能说明它期望拿到流式结果，不能直接外推为稳定重试策略主口径。

### 11. Codex 来路认证头在本次样本里是 Authorization

本次 `Codex` 样本里观察到的认证头是:

1. `Authorization: Bearer ...`

### 12. 对适配设计的直接影响

这次抓样直接证明了以下设计约束:

1. `Claude Code` 本地入口必须继续保持 Anthropic `Messages` 口径。
2. `openai_responses` 槽位必须由本地适配器把 `/v1/messages` 翻成 `/v1/responses`。
3. 流式是两边共同主链，因此适配器必须优先实现流式翻译。
4. 标准工具结构在两边都存在，因此适配器必须先覆盖工具主链。
5. Anthropic 入口 query 只需要在本地入口语义内成立，不应自动外推为 OpenAI 上游 query。

### 13. 当前仓库对缓存字段的已知证据边界

当前仓库里现有抓样只直接证明了请求侧存在缓存相关输入信号:

1. `Claude Code -> /v1/messages` 请求内容里出现过 `cache_control`。
2. `Codex -> /v1/responses` 请求体里出现过 `prompt_cache_key`。

当前仓库尚未收录一份 `right.codes` 成功响应的脱敏抓样，因此:

1. 响应侧 `usage` 的缓存字段结构还没有在本仓库材料里被真实样本锁定。
2. 当前实现对缓存命中率的统计，先按 OpenAI `Responses` 常见 `usage` 口径做兼容读取。
3. 如果后续拿到 `right.codes` 响应抓样，需直接用真实样本回填本文档，并同步校正实现与 spec。

## 本轮兼容结论

围绕固定供应商 `right.codes` 的真实排障，本轮额外确认了以下兼容结论:

1. 当前 `openai_responses` 适配应以 `right.codes` 的真实流式行为为准。
2. `Claude Code` 请求中的 `metadata` 不应继续下发给该供应商；否则会触发上游拒绝。
3. 供应商错误信息不总是放在 `error.message`，也可能出现在 `detail` 或其他简化字段中，因此本地错误透传不能只依赖单一字段。
4. 流式完成态事件可能补带已经输出过的内容，本地翻译时需要避免把同一文本块重复回放给下游。

## 如何使用本记录

当任务涉及以下场景时，优先按需读取本文档:

1. 设计 `openai_responses` 适配器
2. 实现本地 HTTP 入口
3. 处理 `/v1/messages` 与 `/v1/responses` 之间的翻译
4. 排查流式主链与供应商兼容
5. 排查 `Authorization` 与 `x-api-key` 两种来路头部

如果后续抓样发现 `Claude Code` 输入面有稳定变化，应直接更新本文档，并在同一次变更里同步修正文档主口径中受影响的边界或实现描述。
