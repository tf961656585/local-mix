# local-mix

## 仓库定位

本仓库用于开发一个面向 `Claude Code` 的本地路由代理。

它对 `Claude Code` 提供统一的 local server 入口，并把 `opus`、`sonnet`、`haiku` 三个固定槽位分别转发到用户配置的不同上游。

## 稳定原则

1. `opus`、`sonnet`、`haiku` 在本项目中是固定路由别名，不是能力等级承诺。
2. 首版只支持 `opus`、`sonnet`、`haiku` 三个固定槽位，不做通用扩展设计。
3. 本项目只做路由与转发，不做模型治理、能力判断、兼容性判断或策略决策。
4. 用户通过 `yaml` 配置文件分别维护三个槽位的上游配置。
5. 首版配置变更通过重启 local server 生效。
6. 当槽位是 `openai_responses` 时，当前实现以固定供应商 `right.codes` 的真实流式行为作为适配基准，不以“任意标准 Responses 上游都应等价可用”作为默认前提。
7. 当前阶段 `openai_responses` 只收口流式主链；非流式不作为本轮主闭环目标。

## 阅读顺序

1. 先读本文件，理解仓库级稳定规则。
2. 需要设计层导航时，再读 `docs/agent-map.yaml`。
3. 按 `docs/agent-map.yaml` 定向读取最小必要设计文档。

## 测试方案

- 框架：Node.js 内置 `node:test` + `node:assert/strict`
- 运行：`node --import tsx --test test/**/*.test.ts`
- 类型检查：`tsc -p tsconfig.json --noEmit`
- 测试文件按领域分目录，统一 `*.test.ts` 命名
- `test/helpers/server-harness.ts`：启动真实被测服务，返回 baseUrl / close() / envKeys
- `test/helpers/upstream-stub.ts`：启动 mock upstream server，记录请求并允许自定义响应

## 设计主口径

当前设计层主文档为:

- `docs/business-scope.md`
- `docs/rules-and-boundaries.md`
- `docs/configuration.md`
- `docs/openai-responses-adapter-spec.md`
- `docs/implementation-baseline.md`

新增设计文档时，必须保持单一主口径，禁止并行保留冲突版本。

## Claude Code 接入锚点

涉及 `Claude Code -> local server -> upstream` 这一条开发主链时，按以下口径阅读:

- `docs/rules-and-boundaries.md`: 定义本地入口职责、模型名归槽规则、入口认证边界与上游协议边界
- `docs/configuration.md`: 定义哪些信息允许进入 `yaml` 配置，哪些接入规则固定内建而不做成配置
- `docs/openai-responses-adapter-spec.md`: 定义接 `right.codes` 流式上游时，本地适配器的职责、边界与最小闭环
- `docs/implementation-baseline.md`: 定义当前阶段必须先闭环的本地入口、流式转发、适配与验证口径
- `docs/capture-method.md`: 定义抓样方法、脱敏约束与归档方式
- `docs/claude-code-capture-record.md`: 保存一次真实抓样得到的输入面分析记录与供应商兼容结论，供实现与排障时按需查看
