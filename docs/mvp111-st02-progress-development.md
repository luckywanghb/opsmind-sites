# MVP1.1.1 ST-02 开发报告 — 实时节点进度收尾 + 类型契约清零

日期：2026-09-10　分支：task/mvp111-st02-progress（基于 main@10d3bb1）　执行：k3-256k / high

## 一、进度生命周期核对表

| 环节 | 现状/改动 | 验证 |
|---|---|---|
| 节点开始/结束/失败持久化 | `lib/agent/graph.ts` `withProgress` 对每个节点发 started/completed/failed；`lib/server/runtime.ts` `executeChat` 的 `onProgress` 逐事件累积并经 `runs.updateProgress` 以 `json_set(runtime_metadata_json,'$.progress_events',…)` 写入 D1（仅 lifecycle=STARTED 可写） | tests/runtime/progress-events.test.ts 新增“失败路径持久化”断言：14 个事件逐一持久化、快照逐个递增、末事件为 generate_response/failed |
| 终态落库保留进度（本次修复的缺陷） | `finalize` 用内存 RunRecord 整列覆盖 `runtime_metadata_json`，会把 updateProgress 增量写入的 `progress_events` 抹掉。修复：executeChat 在构造 FAILED/SUCCEEDED 终态记录时把 `progress_events` 合并进 `runtimeMetadata`（仅进度写入路径，未动 persistence 内部与 buildProductionGateway/模型路由区域） | 同上测试断言 `finalizeFailed`/`finalizeSucceeded` 收到的记录里 `runtimeMetadata.progress_events` 与最后一份快照完全一致 |
| 前端轮询 | `lib/ui-api.ts` `sendChat` 在传入 runId+onProgress 时以 350ms `setInterval` 轮询 `GET /api/v1/runs/:id`，增量回放 `progressEvents.slice(seenProgress)`，与 SSE 流并行（传 runId 时 SSE 的 progress 帧不再重复消费） | tests/ui/chat-progress.test.ts 新增：答案流未结束时中间节点可见、仅增量推送、轮询 URL 固定为同一 run |
| 终态停止轮询与清理 | `sendChat` 所有出口（成功、HTTP 错误、流错误、异常）都在 `finally`/`catch` 中 `clearInterval`；ChatWorkspace `finally` 清 `progressSteps`/`pendingTurnId`/`sending` | UI 测试：result 到达后再推进 1400ms 虚拟时间，轮询次数不再增长 |
| 失败不无限加载 | SSE `error` 帧 → `chatStreamError` 抛出带 code/runId 的 UiApiError，轮询停止；ChatWorkspace 失败分支展示错误并按 failedRunId 拉取终态详情 | UI 测试：失败路径 rejects（MODEL_INVOCATION_FAILED, runId 匹配）且轮询停止 |
| 同 Run 对应 | 客户端生成 runId 随请求体 `run_id` 上行，服务端 `input.runId ?? newRunId()`；轮询只查该 runId；`normalizeRunDetail(payload, expectedRunId)` 对 run_id 不匹配直接拒绝 | UI 测试：所有轮询请求 URL 均为该 run；`normalizeRunDetail` 对异 run 负载抛 INVALID_RESPONSE |
| 刷新后恢复最终状态 | `openThread` → `getThreadDetail` → `selectLatestRunId` → `loadRun` → `publicRun` 从 `runtime_metadata.progress_events` 还原 `progress` 数组；终态（lifecycle/agent 状态、final_reply、error_code）同源恢复 | UI 测试：FAILED 终态负载还原出 4 条进度事件并经 `reduceProgressEvent` 重放为 done/failed 步骤 |

验收语义覆盖：中间节点在答案完成前可见 ✅；节点与同一 Run 对应 ✅；失败/结束不无限加载 ✅；刷新后恢复最终状态 ✅。

## 二、350ms 轮询结论

**保留 350ms，不改。** 理由：

1. 必要性：两轮 SSE 方案在托管 edge 代理下因缓冲合并未达效果（见 56dfe17 提交背景）；轮询持久化进度对代理缓冲免疫，且天然支持刷新恢复。350ms 使秒级模型节点在开始后约一个间隔内可见，满足“至少一个中间节点在答案完成前可见”的演示语义。
2. 成本：一次轮询 = 一次 owner 作用域 D1 读；单个 Run（数秒至几十秒）产生约 10–100 次读，量级可忽略。轮询在 Run 终态（SSE 流结束）后立即停止，失败路径同样停止。
3. 不调快：低于 ~300ms 对“可见性”无感知收益，只增加读放大。不调慢：1s+ 会明显削弱实时演示观感。
4. 已知可忽略边角：Run 在两次轮询之间进入终态时，轮询最多多空转一拍，随后被流结束停止；轮询失败被静默吞掉（表现为进度不更新，不影响终态）。

## 三、类型清零证据

- 口径说明：任务卡记 26 处；当前 `npx tsc --noEmit` 在本工作区与主检出（只读核对）均报告 16 处，文件分布与任务卡一致，差异为计数口径。本任务修复其中 15 处，剩余 1 处（tests/independent/runtime-d1-composition.test.ts:130）按边界归 ST-03，未动。
- 修复后：`tsc --noEmit` 输出仅上述 1 处 ST-03 错误，其余为 0。
- 修复方式（无 any / @ts-ignore）：
  - 应用代码 2 处：`app/api/v1/config/preview/route.ts` 的 ChatInput 补上 `runId`（与显式传入 executeChat 的 runId 同一值）；`components/opsmind/ChatWorkspace.tsx` 的 `runProjection` 补 `progressEvents: []`（UiChatResponse 不携带进度，空数组如实）。
  - 测试 13 处：ChatInput 字面量补 `runId`（runId 变量在作用域内的直接引用同一值，其余为 `null`——executeChat 不读 input.runId，实际 run 标识由显式参数决定）；progress-events.test.ts 的 onProgress 回调改为块体以符合 `void | Promise<void>` 签名。

## 四、验证结果

- `npx tsc --noEmit`：仅 ST-03 文件 1 处，其余 0（见上）。
- `npm run build`：通过（dist/server/wrangler.json 已生成）。
- 重点测试：`tests/runtime/progress-events.test.ts` 4/4、`tests/ui/chat-progress.test.ts` 10/10 通过（合计 14/14）。
- 全量 `node --import tsx --test tests/*/*.test.ts`（沙箱）：165 项，123 通过、40 失败、2 跳过。**40 项失败逐一核对全部为 `listen EPERM 127.0.0.1`（miniflare/wrangler 需要 loopback 监听，沙箱拒绝）**，无一项与本次改动相关；沙箱内可运行的 123 项（165 − 40 loopback − 2 skip）全绿。按任务约定需在提权环境重跑，预期恢复为基线口径：159/165 通过 + ST-03 的 4 项既有失败 + 2 跳过。
- `npm run lint`：无新增告警（修复了本次新增的一例 no-base-to-string；剩余告警均在 components/ui、components/ui/chart、ST-03 文件等未触碰区域）。

## 五、剩余线上待核清单

1. 提权环境全量复跑：确认 40 项 loopback 受阻测试在提权后为“仅 ST-03 的 4 项失败”（本会话沙箱 listen EPERM 且提权审批未弹出，无法自验）。
2. 托管 Sites 实机核对（父任务 ST-01 线上部分）：中间节点可见延迟、轮询经生产代理的稳定性、终态后页面无持续请求。
3. 本次 finalize 保留 progress_events 的修复已经 mock 仓储断言；真实 D1 读写路径（json_set 与整列覆盖的先后语义）需随第 1 条一并复跑确认。
4. 已知非目标项：刷新后历史进度事件已恢复到 `UiRunDetail.progressEvents`，但 RunInspector 当前不展示历史进度列表（只展示终态/trace）；如需展示属后续增强，不在本版验收语义内。
