# TASK-MVP2-02 — MVP2.1 结构化交接 交付记录

Status: 已交付（2026-09-13）。Owner: 开发子代理（kimi-for-coding, high）。分支: `task/mvp2-02-handoff`（从 main@97ed866 切出）。依赖: TASK-MVP2-01 已集成。

## 版本目标达成

排查无法继续（或用户主动要求转人工）时，把已完成工作变成他人可接手的材料：接手人仅凭材料即可知道问题是什么、已查过什么、还缺什么、下一步做什么；每项关键事实可追溯到 evidenceId / Run / 排查步骤序号。材料可持久化、刷新后可见可复制可导出；用户补充与系统摘要分离；全链路只表达「已生成交接材料」，无任何「已提交/已转派成功」表述。

## 实现清单

### 结构化交接契约（复用并扩展现有 handoff，无平行概念）
- `lib/agent/types.ts`：`HandoffState` 扩展 `document: HandoffDocument | null`（旧 run 记录读取为 null，向后兼容）；新增 `HandoffDocument`（handoffId/threadId/runId/status=GENERATED/createdAt/problemDescription/impactObjects/confirmedFacts/stepsTaken/unknowns/suggestedNextSteps/userSupplement）、`HandoffFact`（statement + source + evidenceId + runId + stepIndex）、`HandoffStepRecord`、`HandoffUserSupplement`、`HandoffSummaryOutput`（模型侧契约）、`HandoffSupplementInput`；`RecentCheckpoint` 增加 `handoff`；`RunMetaState` 增加 `runId`（来源装订用）。
- `lib/agent/handoff/build.ts`：`parseHandoffSummary` 严格解析（缺字段/坏类型/未知来源一律拒绝并计入结构化矫正预算）；`buildHandoffDocument` 代码装订——SYSTEM 事实的 evidenceId 必须存在于当次 Run 证据清单，否则诚实降级 UNVERIFIED（evidenceId/runId 置空）；步骤序号/标题取自锁定的 SOP 版本（`resolveSopDocument(sopDocumentId, sopVersion)`），观察文本保留 USER_OBSERVATION 语义；unknowns 合并会话记录；`applyHandoffSupplement` 只触碰 userSupplement（不可变更新，系统生成部分逐字节不变）。
- `lib/agent/handoff/render.ts`：生成回执、纯文本、Markdown 三种代码呈现；导出含来源标注（系统证据 · 证据 E1 · Run xxx · 排查步骤 n；用户观察（未经系统验证）；未验证），用户补充单独成节并标注「不作为系统证据」；标题/回执均只表达已生成材料、未提交外部渠道。

### 模型集成（真实结构化调用，扩展 HANDOFF_GENERATION 输入）
- `lib/agent/model.ts`：新增 `HANDOFF_SUMMARY_SCHEMA`（HandoffSummaryOutput）；`StructuredInvokeOptions` 支持按调用覆盖 schema（同一 HANDOFF_GENERATION 任务两种结构化契约：有会话/显式转人工走摘要 schema，harness 强制转人工保持既有 GroundedResponsePlanOutput 不变）。
- `lib/agent/prompts.ts`：`handoffSummaryMessages` —— HANDOFF_GENERATION 的扩展输入＝排查会话记录（锁定版本、步骤与观察、unknowns、exit_reason）＋当次 Run 证据清单＋对话摘要（recent_turns/confirmed_facts/last_assistant_message）；schema_rules 明确禁止编造 evidence_id、用户观察不得写成系统事实。
- `lib/agent/graph.ts`：`generate_handoff` 节点双路径——`troubleshooting 会话存在` 或 `ACTION_DECISION 显式 TRANSFER_HUMAN 且无 safety 拦截` → 结构化路径（模型摘要 + 代码装订 + renderHandoffGeneratedMessage，任务态 TRANSFERRED）；安全拦截/运行上限等 harness 强制转人工（`setBlocked` 会把 decision 改写为 TRANSFER_HUMAN，靠 `blockedReason` 区分）→ 保持 MVP1 grounded plan 路径字节级不变。`present_sop_update` 的 EXITED_UNRESOLVED 回复追加交接建议（回复「生成交接单」即可），不改 render.ts 的 MVP2.0 契约正文。

### 持久化（复用 checkpoint 体系，无 DB schema 变更/迁移）
- checkpoint_json 承载交接材料（64KB 预算内，典型 <4KB）；`lib/server/persistence/validation.ts` 新增 `canonicalHandoffDocument` 强校验（checkpoint 与 run handoff_json 共用）：SYSTEM_EVIDENCE 事实必须带 evidenceId+runId，非系统证据事实不得携带 evidenceId（用户修改不得伪装系统证据）；旧 checkpoint/run 无 handoff/document 字段读取为 null（兼容），损坏 fail closed（ConversationDataIntegrityError/RunDataIntegrityError）；snake_case 兼容。
- `lib/server/runtime.ts`：`createInitialState` 从 checkpoint 恢复材料（后续 run 继续携带）、接收 `runId` 装订来源；`checkpointFromState` 写入材料；`publicResponse` 携带 `handoff.document`。
- `lib/server/persistence/contracts.ts` + `conversations.ts`：`ConversationRepository.updateHandoffSupplement?`（可选方法，内存测试仓库不受影响；D1 实现拒绝 run 租约占用与未生成材料的情形，写入前过 `canonicalHandoffDocument` 与 64KB 预算）。**revision 语义说明（偏离）**：checkpoint revision 与 Run 租约强绑定（completeRun 校验 revision==lease.revision+1），补充编辑不经过 run，故只更新 checkpoint_json/updated_at 与 threads.updated_at，不触碰 revision；并发保护依赖「active_run_id 必须为 NULL」前置校验 + D1 单语句批事务。
- run 侧：`agent_runs.handoff_json` 现承载完整 HandoffState（含 document），接手人可从 Run 追溯。

### API / UI
- `app/api/v1/threads/[threadId]/handoff/route.ts`：PATCH 用户补充（仅 impact_scope/contact/expected_by/notes 四字段，422 校验），返回更新后的材料投影。
- `lib/server/projections.ts`：`publicHandoff` 投影随线程详情 checkpoint 暴露（刷新后仍可见）。
- `lib/ui-api.ts`：`UiHandoffDocument` 类型族与容错归一化；`UiHandoff` 扩展 document；线程详情带 handoff；`updateHandoffSupplement` 前端调用；进度标签 `generate_handoff: 生成交接材料`。
- `components/opsmind/HandoffPanel.tsx`（新）：交接卡片——状态徽标「已生成交接材料」+ 生成时间/Run；分节展示（问题描述/影响对象/已确认事实含来源/已做步骤与观察/仍未知/建议下一步）；一键复制纯文本（clipboard）；导出 Markdown（Blob 下载）；用户补充编辑区（四字段表单，保存走 PATCH，单独成节标注「未经系统验证，不作为系统证据」）；诚实性提示条。
- `components/opsmind/ChatWorkspace.tsx`：handoffDoc 状态随聊天响应/线程详情恢复/新会话清除；卡片渲染于 SOP 面板上方；终态徽标文案 `transferred: 已生成交接材料`（替代「已转人工」，状态诚实）。
- `components/opsmind/SopPanel.tsx`：EXITED_UNRESOLVED 终态增加「生成交接单」按钮（发送「生成交接单」，提示仅生成材料不提交外部渠道）。
- `components/opsmind/RunInspector.tsx` / `components/settings/SettingsWorkspace.tsx`：HANDOFF_GENERATION 任务标签「交接材料生成」；运行详情交接段在材料存在时显示「已生成交接材料（未提交外部渠道）」。
- `app/globals.css`：交接卡片样式（`opsmind-handoffcard*`，与既有 inspector 的 `opsmind-handoff` 类隔离）。

### 回归体系
- `lib/eval/types.ts`：新增断言 `handoff_document_present` / `handoff_sections_present` / `handoff_fact_source_valid`（总数 19→22）。
- `lib/eval/assertions.ts`：`EvalTurnRecord.handoffDocument` 快照（状态/各节内容/事实来源装订/步骤/补充存在性）。
- `lib/eval/runner.ts`：turn record 携带交接快照（来自 run handoff_json）。
- `evals/regression-v2.json`：suite_version 2.0→2.1，冻结保留全部 v1+v2.0 用例，新增 3 例：
  - M21-HANDOFF-01 排查上限退出→生成交接（sop_status_in + 三种 handoff 断言 + TRANSFERRED）；
  - M21-HANDOFF-02 排查进行中主动转人工（SOP 决策退出后一步生成交接，步骤记录保留）；
  - M21-HANDOFF-03 生成交接后继续对话补充（同线程连续，材料随会话保留，导出格式由单测覆盖）。

### 测试（新增 4 文件，共 22 例）
- `tests/handoff/build.test.ts`（6）：摘要解析严格校验、来源装订降级、步骤装订（锁定版本序号/标题/观察）、unknowns 合并、用户补充与系统摘要分离、幂等 handoffId。
- `tests/handoff/render.test.ts`（4）：纯文本/Markdown 分节与来源标注、补充写入导出、回执状态诚实（无「已提交/已转派成功」）。
- `tests/handoff/checkpoint.test.ts`（6）：checkpoint 往返（含补充）、旧数据兼容 null、损坏 fail closed、装订完整性拒绝（系统证据缺来源/用户事实带 evidenceId）、snake_case 兼容、run handoff_json 新旧形态、序列化往返。
- `tests/handoff/graph-handoff.test.ts`（5）：真实 executeChat + LangGraph + 内存仓库——排查上限退出→生成交接（响应/checkpoint/run 三处持久化、TRANSFERRED、历史诚实 UNRESOLVED）、当次 Run 证据装订 SYSTEM_EVIDENCE(evidenceId+runId)、排查中主动转人工（经 EXIT_UNRESOLVED，材料与会话并存）、生成后继续对话+补充更新+未生成线程拒绝补充、旧能力（工具策略拒绝 harness 强制转人工）保持 grounded plan 路径。
- `tests/handoff/eval-handoff.test.ts`（1 大例）：脚本化 selftest 跑真实 runtime + D1（3 用例全过 + 新断言真实评分），并在同一 D1 库上经 `D1ConversationRepository.updateHandoffSupplement` 真实补充后续跑一轮，验证材料随会话保留且补充不污染系统摘要。
- 既有测试适配（路由扩展的连锁更新）：`tests/independent/runtime-d1-composition.test.ts`（c10/c11 mock 响应改为结构化摘要形态、断言改为材料存在性与 GENERATED 状态）、`scripts/regression/fixtures/selftest-script.json`（ST-03 第三响应改为结构化摘要）、`tests/evals/regression-suite.test.ts`（断言计数 22、v2 suite_version 2.1、M21 用例断言约束）、`tests/regression/{assertions,checks,report}.test.ts`（turn fixture 增加 handoffDocument 字段）、`tests/{api/projections,independent/config-acceptance,storage/d1-repository}.test.ts`（fixture 增加 handoff/document 字段）。

## 偏离说明
1. **双结构化契约共用 HANDOFF_GENERATION**：同一模型任务存在两种结构化输出（GroundedResponsePlanOutput / HandoffSummaryOutput），通过 `StructuredInvokeOptions.schema` 按调用覆盖实现，未新增 MODEL_TASKS（避免配置面与冻结 trace  churn）。
2. **结构化路径路由边界**：`troubleshooting 会话存在` 或 `显式 TRANSFER_HUMAN 决策且无 safety.blockedReason` 走结构化；harness 强制转人工（工具策略拒绝/运行上限，setBlocked 会改写 decision）保持 MVP1 grounded plan 路径。因此「无排查会话也可在任意时刻主动转人工并生成结构化材料」，同时旧安全路径字节级不变。
3. **进行中会话的转人工请求经 SOP 决策退出**：MVP2.0 路由契约（进行中会话 → sop_decide）未改动；模型以 EXIT_UNRESOLVED（USER_EXIT）响应后退出生成未解决小结（已含交接建议），用户再一句「生成交接单」即完成闭环。回归用例 M21-HANDOFF-02 按此三轮流冻结。
4. **无 DB 迁移**：交接材料落在 checkpoint_json 与既有 handoff_json 列（任务卡明确允许的复用方式），db/schema.ts 与 drizzle/ 无变更。
5. **补充编辑不递增 revision**：checkpoint revision 与 run 租约强绑定，非 run 编辑改 revision 会破坏 completeRun 校验；以 active_run_id 前置校验 + 批事务保证一致性（见上）。
6. **HANDOFF_GENERATION 既有业务提示词未改**：旧文案面向 grounded plan 词汇，但新结构化路径由节点级 schema_rules 精确约束（Prompt 配置页仍可配置该节点业务提示词）；改动会扰动冻结的配置快照字符数测试，收益不足。

## 验证命令与结果（实际运行）
- `npx vitest run`：**272 passed | 2 skipped**（跳过 2 个为 OPSMIND_RUN_FORMAT_MODEL_COMPARE / live opt-in 用例，需显式开启；基线 250 → +22）。
- `npm run lint`（oxlint）：0 错误。
- `npm run build`（vinext build）：通过（含新路由 `/api/v1/threads/:threadId/handoff`）。
- 注：wrangler/miniflare D1 用例（eval-sop/eval-handoff/runtime-d1-composition 等）在沙箱内因本地端口监听被 EPERM 拒绝，已在沙箱外实际运行通过；既有 eval-sop 在沙箱内同样失败，属环境限制而非回归。

## 遗留限制
1. 交接材料的系统证据只装订当次 Run 的证据清单；跨 Run 证据（如前几轮查询结果）以 facts 摘要/用户观察形式进入材料，不携带 evidenceId（「没有查到」不等于「没有异常」的边界保持）。
2. 补充编辑（PATCH）与排查/run 无事务化联动；run 进行中（active_run_id 非空）时补充会被 409 拒绝，需稍后重试。
3. Markdown 导出为前端 Blob 下载，文件名固定为 `opsmind-handoff-<id>.md`，未提供后端导出端点。
4. 一线程只有一份交接材料槽；重新生成交接会覆盖旧材料（聊天历史保留）。用户补充随材料保存，重生成后需重新补充。
5. vitest 运行依赖 /tmp/opsmind-vitest 独立安装（npm bug 规避），机器重启后需重建（见 MVP2.0 交付记录第 5 条）。
