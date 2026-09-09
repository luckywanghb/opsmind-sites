# OpsMind Sites

一个只读的合成制造业 IT 运维 Agent 演示应用,完整运行在 Cloudflare Workers / OpenAI Sites 托管环境中,无外部 Python 后端。

用户用中文自由提问,由真实模型(DeepSeek)驱动的 LangGraph Agent 完成理解、工具选择、证据校验与回答渲染;所有事实性回答必须绑定到当前运行中经过校验的工具证据,并渲染为带来源标注的中文文本。

## 功能特性

- 真实模型驱动的自由文本对话,支持澄清式多轮追问(有界上下文恢复)
- 只读工具集:事件、变更、监控指标等合成运维数据查询,以及知识库 / SOP 检索
- 证据接地渲染:回答中的每个事实都解析并重新校验自当前运行的工具证据,拒绝无效引用
- 持久的会话与运行历史(Cloudflare D1,迁移管理 schema,无运行时建表)
- 版本化 Agent 配置与场景工作流(MVP1.1)
- 内置演示场景与可注入知识夹具,便于独立验证
- 中文运维工作台 UI:左侧会话列表,中间对话,右侧可折叠执行检查器

## 技术栈

- vinext(Vite + Next.js 兼容层)构建,运行于 Cloudflare Workers
- React 19 + Tailwind + shadcn/ui
- LangGraph.js(@langchain/langgraph)+ DeepSeek(服务端持有密钥)
- Drizzle ORM + Cloudflare D1(SQLite)
- Zod 做类型校验与结构化输出契约

## 本地开发

要求 Node.js >= 22.13。

```bash
npm install
# 配置模型密钥(不会提交到 git)
echo 'DEEPSEEK_API_KEY=sk-...' > .dev.vars
npm run dev
```

其他命令:

```bash
npm run build        # 构建 Worker 产物到 dist/
npm run start        # 用 wrangler 本地运行构建产物
npm run lint         # oxlint
npm run db:generate  # 根据 db/schema.ts 生成 Drizzle 迁移
```

## 目录结构

- `app/` — Next.js App Router 页面与 `app/api/v1` 接口
- `lib/agent/` — LangGraph 图、模型网关、工具、提示词、证据接地
- `lib/server/` — API 运行时、鉴权、持久化(D1 仓储)、投影
- `db/` — Drizzle schema(`db/schema.ts` 为唯一 schema 来源)
- `drizzle/` — 生成的迁移
- `evals/` — 黄金集评测夹具
- `tests/` — 单元、奇偶、场景、UI 测试
- `docs/` — 治理与交付文档(ADR、任务卡、验证报告)

## 设计契约

- 模型负责理解、动作、工具选择与复核;代码负责类型校验、有界循环、只读策略、持久化与证据渲染
- 事实必须绑定当前运行的有效证据;历史会话只是上下文,不能充当新证据
- 密钥仅存于服务端,绝不写入源码、浏览器包、git 或日志

详细治理约定见 [AGENTS.md](./AGENTS.md),迁移决策见 [docs/ADR-008-sites-migration-proposal.md](./docs/ADR-008-sites-migration-proposal.md)。

## License

[MIT](./LICENSE)
