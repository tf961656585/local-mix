# local-mix

`local-mix` 是一个面向 `Claude Code` 的本地路由代理。

它对外暴露一个统一的 local server，再把 `opus`、`sonnet`、`haiku` 三个固定槽位分别转发到你在 YAML 中声明的不同上游。

## 当前范围

当前设计收口为五件事：

1. 读取本地 YAML 配置
2. 按请求模型名归到固定槽位
3. 对 `anthropic_messages` 上游执行直连转发
4. 对 `openai_responses` 上游执行有界协议适配
5. 把普通响应、流式响应和上游错误返回给 `Claude Code`

首版不做：

1. 自定义新增槽位
2. 热重载配置
3. 自动重试、故障切换、负载均衡
4. 通用多协议网关
5. 无界字段兼容与厂商特判堆叠
6. 本地入口鉴权

## 环境要求

- Node.js `>= 20`

## 快速开始

1. 安装依赖

```bash
npm install
```

2. 复制配置示例

```bash
cp local-mix.example.yaml local-mix.yaml
```

3. 配置上游密钥环境变量

```bash
export PROVIDER_A_API_KEY=your-provider-a-key
export PROVIDER_B_API_KEY=your-provider-b-key
export PROVIDER_C_API_KEY=your-provider-c-key
```

4. 按需修改 `local-mix.yaml`

- `server.host` / `server.port` 定义本地代理监听地址
- `slots.opus` / `slots.sonnet` / `slots.haiku` 分别绑定真实上游
- `upstream_api` 声明该槽位是 `anthropic_messages` 还是 `openai_responses`
- `base_url` 是上游基础地址
- `model` 是该槽位实际转发到的上游模型名
- `api_key_env` 是保存上游密钥的环境变量名

5. 启动服务

```bash
npm run dev -- serve
```

如果配置文件不在默认位置，可以显式指定：

```bash
npm run dev -- serve --config /absolute/path/to/local-mix.yaml
```

## 让 Claude Code 走本服务

按 Claude Code 官方文档，最稳妥的做法是给 Claude Code 配置：

- `ANTHROPIC_BASE_URL`：指向本地代理地址
- `ANTHROPIC_API_KEY` 或 `ANTHROPIC_AUTH_TOKEN`：提供一个来路认证值

本项目首版不会校验这个来路值是否真实有效，所以本地开发时可以先放一个占位值。

推荐做法是在当前仓库创建 `.claude/settings.local.json`，只对你本机当前项目生效：

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:4318",
    "ANTHROPIC_API_KEY": "local-mix-dev"
  }
}
```

如果你更想走 `Authorization: Bearer ...` 形式，也可以改成：

```json
{
  "env": {
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:4318",
    "ANTHROPIC_AUTH_TOKEN": "local-mix-dev"
  }
}
```

也可以只在当前 shell 临时导出：

```bash
export ANTHROPIC_BASE_URL=http://127.0.0.1:4318
export ANTHROPIC_API_KEY=local-mix-dev
```

完成后：

1. 保持 `local-mix` 本地服务已启动
2. 在这个项目目录里启动 `claude`
3. 在 Claude Code 中继续使用 `opus`、`sonnet`、`haiku` 对应的模型入口

此时 Claude Code 会先访问本地 `HEAD /` 与 `POST /v1/messages`，再由 `local-mix` 按固定槽位转发到你在 `local-mix.yaml` 中声明的真实上游。

注意：

- `ANTHROPIC_BASE_URL` 应写到本地代理根地址，不要手动补 `/v1/messages`
- 本地入口的 `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` 只是让 Claude Code 能正常发起请求，不会被拿去作为上游凭据
- 真正发给上游的认证仍然来自 `local-mix.yaml` 里每个槽位的 `api_key_env`

## 抓样思路

如果你需要确认 `Claude Code` 或 `Codex` 的真实输入面，直接以 `docs/` 下的抓样材料为准：

1. `docs/capture-method.md`：抓样方法、脱敏约束与归档方式
2. `docs/claude-code-capture-record.md`：抓样分析与设计结论
3. `docs/captures/2026-04-16/claude-and-codex.redacted.jsonl`：脱敏后的原始抓样文件

如果后续继续抓样，推荐沿用 `docs/capture-method.md` 的方式，并把新的脱敏文件放到 `docs/captures/<date>/`。

## 常用命令

```bash
npm run build
npm run test
npm run start -- serve
```

## 路由行为

- `HEAD /`：本地探测请求
- `POST /v1/messages`：主调用入口
- 请求模型名包含 `opus`、`sonnet`、`haiku` 时，会命中对应固定槽位
- 请求 query 会保留，例如 `beta=true`
- 上游认证只来自各槽位配置里的 `api_key_env`
- 来路 `Authorization` / `x-api-key` 只用于本地入口兼容，不会被当作上游凭据

## 示例配置

完整示例见 [`local-mix.example.yaml`](./local-mix.example.yaml)。
