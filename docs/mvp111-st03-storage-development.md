# MVP1.1.1 ST-03 开发报告 — D1 历史与故障恢复（四项既有失败根因修复）

- 分支：`task/mvp111-st03-storage`（worktree `opsmind-sites-st03`，基于 main@10d3bb1）
- 日期：2026-09-10
- 范围：`lib/server/runtime.ts`（仅终态/回滚/会话占用路径）、`tests/independent/runtime-d1-composition.test.ts`、本报告。未触碰 `db/schema.ts`、`buildProductionGateway`、模型/Prompt/知识配置。

## 逐项根因分类

### 1. `a later structured model failure preserves prior safe trace and records the actual failed node`（夹具失配）

- 现象：实际 trace 为 `select_tool blocked / TOOL_SELECTION_REJECTED` 后 `generate_handoff failed / MODEL_STRUCTURED_OUTPUT_INVALID`，而非期望的完整查询 trace 加 `generate_response failed`。
- 证据链：
  - 夹具消息为 `'查询工单'`，但 `workOrderResponses()` 的 `select_tool` 响应携带 `work_order_id: 'WO20260001'`。
  - `lib/agent/graph.ts` 的 `validateWorkOrderArgument`（`validateContextualToolArguments`）要求 `work_order_id` 出现在当前用户消息中（或来自可信续问上下文）；`'查询工单'` 不含该标识 → 抛 `ToolValidationError` → 非模型错误 → 安全转人工路径（`select_tool blocked` → `generate_handoff`）。
  - `generate_handoff` 依次消费队列中本为 `review`/`decide` 准备的响应（形状不符），两次结构化校验失败后抛 `MODEL_STRUCTURED_OUTPUT_INVALID`。
  - git 证据：守卫引入于 `0e296a4`（Improve shared prompts and Pro agent reliability），晚于测试最后修改 `821b0bf`（preserve atomic D1 writes and truthful failure traces）。测试写成时该守卫不存在，流程可完整走到 `generate_response`。
  - 同文件测试 1 使用含标识的消息 `'WO20260001现在是什么状态？'` 搭配同一 `workOrderResponses()` 全程通过，证明守卫是 intentional 产品行为、通过夹具合法可达。
- 结论：夹具失配。守卫本身是有意的反幻觉产品行为，不改产品、不改断言语义；原语义是让完整查询流程走到 `generate_response` 并记录真实失败节点。
- 修复：夹具消息改为 `'WO20260001现在是什么状态？'`（与测试 1 一致），恢复完整流程。

### 2. `run terminal failure rolls back terminal parent/children and releases the conversation claim safely`（产品缺陷 + 夹具失配叠加）

- 现象：`activeRunId` 残留 `run-terminal-failure`，期望 `null`。
- 证据链：
  - 与 #1 相同的夹具失配先把流程改道到 `generate_handoff` 结构化失败。
  - 图失败 catch（`lib/server/runtime.ts` 原 422 行）中：`finalizeFailed` 一旦抛错（本测试注入的 `run_steps` AFTER INSERT 触发器使其失败）就直接 `throw mapPersistenceError(...)`，**跳过** `failRun(lease)` → 会话占用永不释放（`active_run_id` 残留），该线程后续 `beginRun` 永远 `CONVERSATION_CONFLICT`，违背 MVP1.1.1“失败后能继续提问”。
  - 对照：`finalizeSucceeded` 失败路径（原 457-459 行）在抛错前会 best-effort 调用 `failRun`——两条终态路径行为不对称，证明失败路径遗漏是缺陷而非设计。
- 结论：产品缺陷（终态回滚路径漏释放会话占用），由夹具失配暴露。
- 修复（产品，`runtime.ts` 仅图失败 catch）：`finalizeFailed` 抛错时先 best-effort `failRun(lease)` 再抛出原持久化错误；与 succeeded 路径同构。
- 修复（夹具）：消息补标识；同时把响应队列尾部改为两个 `{}`（沿用测试 7 既有注释认可的模式：一次 bounded correction + 第二次失效），让 run 在 `generate_response` 真实失败、随后 FAILED 终态写被注入触发器中断——精确钉住本次观测到的缺陷链（run 失败 + FAILED 终态写失败 → 占用仍释放）。断言未改。

### 3. `conversation terminal failure rolls back assistant/checkpoint while preserving the SUCCEEDED run boundary`（夹具失配）

- 现象：实际先得到 `MODEL_STRUCTURED_OUTPUT_INVALID`，期望 `CONVERSATION_PERSISTENCE_UNAVAILABLE`。
- 证据链：与 #1 同源——`'查询工单'` 被守卫改道到 `generate_handoff`，消费错位响应后在图内结构化失败，根本走不到 `completeRun`，注入的 `conversation_checkpoints` 触发器从未触发。
- 结论：夹具失配。原语义：完整成功流程后会话落库（checkpoint upsert）失败，整批回滚、SUCCEEDED run 边界保留、占用释放。
- 修复：消息补标识。产品代码无需改动——修复夹具后 `completeRun` 批回滚 + `failRun` 释放路径全部按原断言通过，证明该边界产品行为本已正确。

### 4. `same-thread competing runtime requests yield one success, one conflict, and one durable USER turn`（夹具失配）

- 现象：成功计数 0（两个请求都以 `MODEL_STRUCTURED_OUTPUT_INVALID` 失败）。
- 证据链：与 #1 同源——两个并发请求都用 `'查询工单'`，均被守卫改道后结构化失败，无人到达 `beginRun` 竞争点之后的成功路径。
- 结论：夹具失配。原语义：同线程并发互斥由 `beginRun`/唯一约束保证，恰好 1 成功 1 冲突、仅胜方留下 USER+ASSISTANT 两个持久回合。
- 修复：两个请求的消息都补标识。产品互斥逻辑（`beginNewThread` 唯一约束 → `ConversationConflictError` → 败方 `finalizeFailed` + 409）未改，修复后恰好 1 SUCCEEDED + 1 FAILED（`CONVERSATION_CONFLICT`），符合断言。

### 附带：`ChatInput.runId` 类型缺失（本文件第 130 行，26 处基线类型错误中归本任务的 1 处）

- `ChatInput`（`lib/server/api.ts`，56dfe17 引入）要求 `runId: string | null`；本文件的 `chatInput` 帮助函数漏传。
- 修复：帮助函数返回中补 `runId: null`（`executeChat` 的 runId 由独立参数传入，input.runId 不参与运行时语义）。

## 改动文件清单

1. `lib/server/runtime.ts` — 图失败 catch：`finalizeFailed` 失败时也 best-effort 释放会话占用（+6/-1 行）。未触碰 `buildProductionGateway` 及模型路由 import 区域。
2. `tests/independent/runtime-d1-composition.test.ts` — `chatInput` 补 `runId: null`；上述 4 个测试的夹具消息补 `WO20260001`；测试 10 响应队列尾部改为两个 `{}` 并附注释；未改任何断言。
3. `docs/mvp111-st03-storage-development.md` — 本报告。

## 验证命令与结果（均在本 worktree）

| 命令 | 结果 |
|---|---|
| `npm run build` | 通过（生成 `dist/server/wrangler.json`） |
| `node --import tsx --test tests/independent/runtime-d1-composition.test.ts` | **15/15 通过**（连跑 3 次稳定，并发互斥用例无抖动） |
| `node --import tsx --test tests/*/*.test.ts` | 155 通过 / 2 失败 / 2 跳过（共 159） |
| `npx tsc --noEmit` | 25 处错误（基线 26，本文件 1 处已修，无新增） |
| `npm run lint` | 无新增告警；本任务涉及文件 0 告警 |

全量剩余 2 个失败（`tests/independent/config-acceptance.test.ts` 的 “configured preview uses draft knowledge…” 与 “allowlist and explicit empty knowledge configuration…”）：
- 已在干净 10d3bb1（stash 本任务改动后）复现同样的 2 失败，证明与本任务无关。
- 内容是期望 `deepseek-v4-pro` 而实际 `deepseek-v4-flash`，属主检出在途 Pro 切换 diff / ST-02 边界（`config-acceptance.test.ts` 与 `lib/config` 不在本任务文件边界内），未处置。
- 对照派发基线口径：主检出（含在途 diff）153/159 仅剩本任务 4 失败；本 worktree（干净 main）151/159 含 4 D1 + 2 config；修复后 155/159，不劣于基线且本任务 4 项全绿。

## 遗留问题

1. 上述 2 个 config-acceptance 失败待 ST-02/在途 Pro 切换合入后复验（预期随 Pro 路由到位转绿）。
2. `tsc --noEmit` 其余 25 处类型错误归 ST-02。
3. 本次未新增测试（保持 15/159 验收口径）；`finalizeFailed` 失败路径的占用释放由修复后的测试 10 直接覆盖。
4. 沙箱内 loopback 监听需提权运行测试（`listen EPERM 127.0.0.1`），与任务卡环境说明一致。
