# Capture Method

## 文档定位

本文档定义本仓库的抓样方法。

它回答的是“如何抓”，不是“抓到了什么结论”。抓样结论见 `docs/claude-code-capture-record.md`。

## 方法目标

本仓库的抓样方法只服务两个目的:

1. 观察 `Claude Code -> local server` 的真实输入面。
2. 观察 `Codex -> OpenAI Responses` 的真实输入面。

## 方法边界

抓样方法必须满足以下约束:

1. 原始请求在写入文件前先完成敏感头部脱敏。
2. `Claude Code` 抓样默认不修改用户现有配置。
3. `Codex` 抓样默认使用一次性命令行覆盖，不写回持久配置。
4. 抓样服务只用于本地观察，不承担业务转发职责。

## 抓样服务最小要求

抓样服务最小只需要:

1. 监听本地 HTTP 地址。
2. 记录 `method`、`path`、`query`、请求头与请求体。
3. 在落盘前把 `Authorization`、`x-api-key`、`api-key` 脱敏。
4. 使用 JSONL 一行一条请求写入文件。

如果要同时观察 `Claude Code` 与 `Codex`，抓样服务还应至少接住:

1. `HEAD /`
2. `POST /v1/messages`
3. `POST /v1/responses`

## Claude Code 抓样方法

`Claude Code` 抓样的推荐做法是复用它当前已经配置好的本地入口地址，不改动现有配置。

步骤:

1. 先确认 `Claude Code` 当前已配置的本地入口地址。
2. 如果该地址已被业务服务占用，先停掉业务服务。
3. 让抓样服务监听同一个地址。
4. 在目标目录里运行一次最小提示词请求。
5. 抓样完成后恢复业务服务。

如果需要观察流式失败后的回退行为，可让抓样服务对第一次 `stream: true` 的 `POST /v1/messages` 人工返回一次失败，再对后续请求返回最小可接受响应。

## Codex 抓样方法

`Codex` 抓样默认使用一次性命令行覆盖，不修改用户持久配置。

推荐方式:

1. 保持用户的 `~/.codex/config.toml` 不变。
2. 通过 `codex exec -c ...` 在单次命令中把自定义 provider 的 `base_url` 指向本地抓样服务。
3. 对本次抓样只发送最小请求。

如果当前 provider 采用 OpenAI `Responses` wire API，抓样服务应接住 `/v1/responses`。

## 归档方法

每次抓样结束后，按以下方式归档:

1. 保留脱敏后的原始 JSONL。
2. 把原始 JSONL 放到 `docs/captures/<date>/`。
3. 在 `docs/claude-code-capture-record.md` 中补写这次抓样的分析结论。
4. 如果抓样结论影响设计边界，同一次变更里同步更新主设计文档。

## 本次仓库材料

当前仓库已收录一份脱敏后的抓样原始文件:

- `docs/captures/2026-04-16/claude-and-codex.redacted.jsonl`
