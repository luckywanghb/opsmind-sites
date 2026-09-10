# TASK-MVP111-ST03 — D1 历史与故障恢复（四项既有失败根因修复）

Status: 待派发。基线复现已完成（2026-09-10）：四项失败在最新代码逐项复现。

## 目标

同会话重复提交不产生两个有效执行；失败后能继续提问；回答、Run、历史状态可解释且不相互矛盾。

## 复现命令（已验证）

```
npm run build   # 必须先构建，生成 dist/server/wrangler.json
node --import tsx --test tests/independent/runtime-d1-composition.test.ts
```

需要允许 loopback 监听（沙箱 EPERM 时提权运行）。当前结果：15 项中 11 通过，以下 4 项失败，与 2026-09-09 `docs/answer-display-test.md` 记录一致：

1. `a later structured model failure preserves prior safe trace and records the actual failed node`（测试文件行 892）
   实际：trace 为 `select_tool blocked / TOOL_SELECTION_REJECTED` 后 `generate_handoff failed`；期望：完整查询 trace 且记录真实失败节点。
2. `run terminal failure rolls back terminal parent/children and releases the conversation claim safely`（行 1012）
   实际：`activeRunId` 残留 `run-terminal-failure`；期望：终态回滚后释放为 `null`。
3. `conversation terminal failure rolls back assistant/checkpoint while preserving the SUCCEEDED run boundary`（行 1055）
   实际：先得到 `MODEL_STRUCTURED_OUTPUT_INVALID`；期望：`CONVERSATION_PERSISTENCE_UNAVAILABLE`。
4. `same-thread competing runtime requests yield one success, one conflict, and one durable USER turn`（行 1103）
   实际：成功计数 0；期望：恰好 1 成功 + 1 冲突 + 1 条持久 USER 回合。

## 要求

- 先按根因分类：产品缺陷还是测试夹具失配，逐项写清证据；不允许为了变绿直接改断言，夹具失配必须论证原语义。
- 修复必须覆盖：失败节点真实 Trace 记录、终态回滚与会话占用释放、会话落库失败边界、同会话并发互斥。
- 文件边界：`lib/server/persistence/**`、`lib/server/runtime.ts`（仅终态/回滚/占用路径；不得改 `buildProductionGateway` 及模型路由相关 import 区域——另一在途改动占用该区域）、`lib/server/api.ts`（如确需）。不动 `db/schema.ts`；如根因确需 schema 变更，先停下上报，不自行迁移。
- 不改模型配置、Prompt、知识内容；不做新功能。

## 验收

- 上述 4 项转绿，且其余 11 项不回归。
- 全量 `node --import tsx --test tests/*/*.test.ts` 不劣于派发基线（153/159，仅剩本任务 4 项）。
- `tsc --noEmit` 不新增错误（基线 26 处，归 ST-02）。
- 产出开发报告 `docs/mvp111-st03-storage-development.md`：逐项根因（产品/夹具）、修复点、证据命令与结果。

## 边界补充

`tests/independent/runtime-d1-composition.test.ts` 整体归本任务，含修复其第 130 行附近的 `ChatInput.runId` 类型缺失（26 处基线类型错误中本文件的 1 处）；ST-02 不动该文件。
