# local-mix
一句话定位：面向 Claude Code 的本地路由代理

## 功能概览
- 对 Claude Code 暴露统一 local server 入口
- 把 opus / sonnet / haiku 三个固定槽位分别路由到不同上游
- 支持 Anthropic Messages 和 OpenAI Responses 两种上游协议

## 环境要求
- Node.js >= 20
- macOS / Linux 已验证

## 快速开始
### 1. 安装
```bash
npm install
```

### 2. 创建配置文件
```bash
cp local-mix.example.yaml local-mix.yaml
```

完整示例：

```yaml
# Copy this file to ./local-mix.yaml, then replace the example values below.
server:
  host: 127.0.0.1
  port: 4318

slots:
  opus:
    # Upstream protocol type for this fixed slot.
    upstream_api: anthropic_messages
    # Upstream base URL. Requests will keep the original path and query.
    base_url: https://provider-a.example.com
    # Real upstream model identifier bound to the fixed opus slot.
    model: provider-a-opus-model
    # Environment variable name that stores the upstream API key.
    api_key_env: PROVIDER_A_API_KEY

  sonnet:
    upstream_api: openai_responses
    base_url: https://provider-b.example.com/v1
    model: gpt-5.2
    api_key_env: PROVIDER_B_API_KEY

  haiku:
    upstream_api: anthropic_messages
    base_url: https://provider-c.example.com
    model: provider-c-haiku-model
    api_key_env: PROVIDER_C_API_KEY
```

### 3. 设置环境变量
`api_key_env` 配置的是环境变量名，不是密钥值本身。实际运行时，local-mix 会从 `process.env[api_key_env]` 读取上游认证凭据。

```bash
export PROVIDER_A_API_KEY="sk-your-real-key-here"
export PROVIDER_B_API_KEY="sk-your-real-key-here"
export PROVIDER_C_API_KEY="sk-your-real-key-here"
```

### 4. 启动服务
```bash
npm run dev -- serve
```

如需指定其他配置文件路径：

```bash
npm run dev -- serve --config /absolute/path/to/local-mix.yaml
```

### 5. 让 Claude Code 连接到本服务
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

### 6. 验证
启动 `claude`，发一条请求，确认能够收到正常响应即可。

## 配置说明
### 配置文件格式
配置文件使用 YAML，默认路径为项目根目录 `local-mix.yaml`，可通过 `--config` 指定其他路径。

### 字段说明表
| 字段 | 必填 | 说明 |
|---|---|---|
| server.host | 是 | 监听地址 |
| server.port | 是 | 监听端口 |
| slots.<name>.upstream_api | 是 | 只允许 anthropic_messages 或 openai_responses |
| slots.<name>.base_url | 是 | 上游基础地址 |
| slots.<name>.model | 是 | 上游真实模型标识 |
| slots.<name>.api_key_env | 是 | 存储该槽位 API 密钥的环境变量名 |

### api_key_env 机制
配置文件中写的是环境变量名而非密钥值。运行时 local-mix 读取 `process.env[api_key_env]` 的值作为上游认证凭据。
如果环境变量未设置，请求该槽位时会报错。

### 配置变更生效
修改配置后需重启 local-mix 服务，首版不支持热重载。

## 路由规则
- 模型名归槽：请求中 model 包含 opus / sonnet / haiku 时命中对应槽位，不匹配则返回错误
- 端点：HEAD / 探测、POST /v1/messages 主入口
- 保留原始 query 参数（如 beta=true）
- 入口认证：兼容 Authorization / x-api-key 头但不校验

## 项目结构
```text
local-mix/
  src/
    cli/
      serve.ts
    config/
      load-config.ts
      types.ts
      validate-config.ts
    domain/
      resolve-slot.ts
      slot.ts
    errors/
      local-error.ts
    logging/
      cache-rate-tracker.ts
      logger.ts
    proxy/
      build-upstream-request.ts
      forward-anthropic-messages.ts
      forward-messages.ts
      forward-openai-responses.ts
      open-upstream-response.ts
      openai-responses/
        cache-usage.ts
        detect-incremental.ts
        prompt-cache-key.ts
        session-state.ts
        sse.ts
        translate-request.ts
        translate-response.ts
        translate-stream.ts
        types.ts
    server/
      create-server.ts
      routes/
        messages.ts
        root.ts
    index.ts
  test/
    config/
      load-config.test.ts
    domain/
      resolve-slot.test.ts
    helpers/
      server-harness.ts
      upstream-stub.ts
    integration/
      server.test.ts
    logging/
      logger.test.ts
    proxy/
      build-upstream-request.test.ts
      openai-responses.test.ts
  docs/
  local-mix.example.yaml
  package.json
```

## 开发命令
- `npm run build` — 编译 TypeScript
- `npm run typecheck` — 类型检查
- `npm run dev -- serve` — 开发模式启动
- `npm run start -- serve` — 编译后启动
- `npm run test` — 运行测试

## 常见问题
### 1. 配置文件未找到
常见报错：`config file not found: /path/to/local-mix.yaml`

解决方式：
- 确认项目根目录下存在 `local-mix.yaml`
- 如果配置文件不在默认位置，启动时显式传入 `--config /absolute/path/to/local-mix.yaml`

### 2. 环境变量未设置
常见报错：`missing api key env: PROVIDER_A_API_KEY`

解决方式：
- 确认 `api_key_env` 填的是环境变量名，不是实际密钥
- 在启动 local-mix 的同一个 shell 中先执行 `export PROVIDER_A_API_KEY="..."`
- 修改环境变量后重新启动服务

### 3. 模型名不匹配
常见报错：`unknown model for fixed slots` 或 `request model is required`

解决方式：
- 在 Claude Code 中使用包含 `opus`、`sonnet`、`haiku` 的模型名
- 确认请求体里有 `model` 字段
- 不要把真实上游模型名直接当作 Claude Code 请求模型名

### 4. YAML 格式错误
常见报错：`config yaml parse failed: /path/to/local-mix.yaml` 或 `invalid config field: ...`

解决方式：
- 检查缩进是否一致，避免 tab 与空格混用
- 确认 `server.host`、`server.port`、`slots.<name>.upstream_api`、`base_url`、`model`、`api_key_env` 都已正确填写
- 确认 `upstream_api` 只使用 `anthropic_messages` 或 `openai_responses`

### 5. Claude Code 连接不上
常见现象：Claude Code 无法访问本地服务或握手失败。

解决方式：
- 确认 local-mix 已启动并监听在配置端口
- 确认 `ANTHROPIC_BASE_URL` 指向 `http://127.0.0.1:4318` 这类根地址，不要手动追加 `/v1/messages`
- 确认已设置 `ANTHROPIC_API_KEY` 或 `ANTHROPIC_AUTH_TOKEN`
- 优先把这些变量写入 `.claude/settings.local.json`

### 6. 上游认证失败
常见现象：本地服务可连通，但上游返回 401、403 或认证错误。

解决方式：
- 确认对应槽位的 `api_key_env` 指向正确环境变量名
- 确认该环境变量值就是目标上游可用的真实密钥
- 确认 `base_url` 与 `upstream_api` 和目标供应商协议一致
- 如果是 `openai_responses` 上游，确认该上游确实支持当前实现覆盖的流式主链

## 许可证
本项目基于 MIT 许可证发布，详见 [LICENSE](./LICENSE)。
