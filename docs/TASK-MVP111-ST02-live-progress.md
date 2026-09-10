# TASK-MVP111-ST02 — 实时节点进度收尾 + 类型契约清零

Status: 待派发。

## 目标

运行中的真实中间节点在答案完成前可见；节点与同一 Run 对应；失败/结束不无限加载；刷新后能查到最终状态。同时清零 main 上 26 处 tsc 类型错误（进度提交 56dfe17 系列改了 `ChatInput.runId`、`UiRunDetail.progressEvents` 契约但未同步全部调用方）。

## 背景

- 进度链路：节点进度持久化于 Run（56dfe17 起前端轮询持久化进度，替代此前两轮未达效果的 SSE）。当前轮询间隔 350ms，需评估是否必要/合理并记录结论。
- 已知类型错误 26 处（2026-09-10 基线，HEAD 与在途 diff 一致），分布在：`app/api/v1/config/preview/route.ts`、`components/opsmind/ChatWorkspace.tsx`、`tests/config/backend.test.ts`、`tests/independent/config-acceptance.test.ts`、`tests/independent/runtime-d1-composition.test.ts`、`tests/independent/shared-prompt-flow-format-reliability.test.ts`、`tests/independent/shared-prompt-flow-live.test.ts`、`tests/independent/worker-e2e-entry.ts`、`tests/runtime/failure-trace.test.ts`、`tests/runtime/progress-events.test.ts`。其中两处是应用代码（preview route、ChatWorkspace），不是纯测试问题。
- 线上部分（实际 Sites 表现）不在本任务范围，由父任务发布验收时核对。

## 要求

- 核对并补齐进度生命周期：节点开始/结束/失败持久化 → 前端轮询 → 终态停止轮询与清理 → 刷新后从持久化恢复最终状态。
- 失败路径不得无限加载；轮询在 Run 终态后必须停止；节点展示不得串 Run。
- 修复全部 26 处 tsc 错误；禁止用 `any`/`@ts-ignore` 压错误。
- 文件边界：`lib/ui-api.ts`、`lib/server/runtime.ts`（仅进度事件写入/读取路径；不得改 `buildProductionGateway` 及模型路由相关 import 区域——另一在途改动占用该区域）、`components/opsmind/**`、`app/api/**`、`lib/agent/graph.ts`（如确需）、`tests/ui/**`、`tests/runtime/**`、以及其余含类型错误的测试文件。不动 `lib/server/persistence/**` 内部实现（ST-03 占用）；如进度读取必须改持久化接口，先停下上报。
- 不改模型配置、Prompt、知识内容；不重开配置实验入口。

## 验收

- `tsc --noEmit` = 0 错误。
- `tests/runtime/progress-events.test.ts`、`tests/ui/chat-progress.test.ts` 覆盖：中间节点可见、同 Run 对应、终态停轮询、失败不无限加载、刷新恢复。
- 全量 `node --import tsx --test tests/*/*.test.ts` 不劣于派发基线（153/159，仅剩 ST-03 的 4 项）。
- `npm run build` 通过；`npm run lint` 无新增告警。
- 产出开发报告 `docs/mvp111-st02-progress-development.md`：生命周期核对表、350ms 轮询结论、类型清零证据、剩余线上待核清单。

## 边界补充

`tests/independent/runtime-d1-composition.test.ts` 整体归 ST-03（含其第 130 行附近的 `runId` 类型缺失修复），本任务不动该文件。本任务负责其余 25 处类型错误；验收口径相应为：除该文件外 `tsc --noEmit` 清零，两分支合并后总数为 0。
