# Configuration

## 配置设计目标

首版配置只服务于固定三槽位路由与有界 OpenAI 适配，不服务于通用平台扩展。

配置设计原则是:

1. 概念尽量少。
2. 映射关系显式。
3. 不引入隐式回退。
4. 不为未来泛化预埋多层抽象。

## 首版配置结构

首版配置固定使用 `yaml`。

首版配置只保留两类信息:

1. local server 监听信息
2. 三个固定槽位的直连上游配置

## local server 信息

local server 信息用于定义本地代理自身如何被连接。

首版最小只需要:

1. 监听地址
2. 监听端口

首版不在 `server` 段引入:

1. 本地入口密钥
2. 本地入口 token
3. 本地 auth mode

## slots

`slots` 只定义三个固定槽位:

1. `opus`
2. `sonnet`
3. `haiku`

首版约束:

1. 只允许这三个槽位名。
2. 三个槽位都必须显式出现。
3. 每个槽位都直接声明自己的上游信息。
4. 不支持空值。
5. 不支持默认槽位。
6. 不支持兜底槽位。

每个槽位的最小必填信息为:

1. `upstream_api`
2. `base_url`
3. `model`
4. 认证信息的引用方式，例如 `api_key_env`

`upstream_api` 当前只允许两种值:

1. `anthropic_messages`
2. `openai_responses`

字段语义如下:

1. `upstream_api`：声明该槽位最终接的上游协议类型。
2. `base_url`：上游基础地址。
3. `model`：该槽位绑定的真实上游模型标识。
4. `api_key_env`：保存该槽位上游认证值的环境变量名。

首版不引入额外复用层，也不引入额外映射层。

当槽位声明为 `openai_responses` 时，当前实现按固定供应商 `right.codes` 的真实流式行为解释该配置，而不是把它视为“任意标准 Responses 供应商”的通用兼容声明。

当槽位声明为 `openai_responses` 时，可选配置字段如下:

- `openai_thinking_effort`：控制发往上游的 `reasoning.effort` 取值。允许值: `low`、`medium`、`high`。不配置时默认 `high`。仅对 `openai_responses` 槽位生效。

## 请求模型名与槽位关系

首版不把“请求里的模型名如何归到 `opus`、`sonnet`、`haiku`”做成配置。

这条规则固定内建:

1. 请求模型名包含 `opus` 时，命中 `opus` 槽位。
2. 请求模型名包含 `sonnet` 时，命中 `sonnet` 槽位。
3. 请求模型名包含 `haiku` 时，命中 `haiku` 槽位。
4. 请求模型名本身就是 `opus`、`sonnet`、`haiku` 时，按同名槽位处理。

因此，`yaml` 只负责声明三个槽位各自的上游，不负责声明输入模型名到槽位的映射表。

## 本地入口认证与配置的关系

首版不把 `Claude Code -> local server` 的入口认证做成配置项。

这意味着:

1. 不新增本地入口密钥字段。
2. 不新增本地 Bearer token 字段。
3. 不新增“是否校验来路认证”的开关。
4. 上游认证信息仍只在各槽位配置中声明。

## 推荐示例

```yaml
server:
  host: 127.0.0.1
  port: 4318

slots:
  opus:
    upstream_api: anthropic_messages
    base_url: https://provider-a.example.com
    model: model-x
    api_key_env: PROVIDER_A_API_KEY

  sonnet:
    upstream_api: openai_responses
    base_url: https://right.codes/codex/v1
    model: gpt-5.4
    api_key_env: RIGHT_CODES_API_KEY
    # openai_thinking_effort: medium

  haiku:
    upstream_api: openai_responses
    base_url: https://right.codes/codex/v1
    model: gpt-5.4-mini
    api_key_env: RIGHT_CODES_API_KEY
```

## 上游协议与路径语义

当槽位是 `anthropic_messages` 时:

1. 本地代理按 Anthropic 入口路径转发到上游。
2. `Claude Code` 的 query 语义继续保留到上游。

当槽位是 `openai_responses` 时:

1. 本地代理把 Anthropic 消息请求翻译为 OpenAI `Responses` 请求。
2. 上游目标路径由适配器固定解释，不再要求与本地入口路径同名。
3. `Claude Code` 入口上的 Anthropic 专属 query 不自动成为 OpenAI 上游 query。
4. 已确认不被固定供应商接受的字段，不继续进入上游请求；当前已确认 `metadata` 属于此类。

## 未知槽位的处理

如果请求里的模型名既不是 `opus`、`sonnet`、`haiku`，也不能按固定 family 规则归到这三个槽位之一，本地代理直接拒绝。

首版不支持:

1. 原样透传未知槽位
2. 把未知槽位路由到默认目标
3. 把未知槽位回退到外部默认配置

## 空槽位的处理

首版不存在空槽位语义。

这意味着:

1. 不允许通过留空表示“暂不接管”
2. 不允许通过留空表示“继续走原本配置”
3. 不允许通过留空把回退行为隐式交给本地代理

## 配置文件格式边界

首版配置文件格式固定为 `yaml`。

当前设计只收口 `yaml` 中必须表达哪些信息、这些信息之间如何关联、哪些值不被允许。
