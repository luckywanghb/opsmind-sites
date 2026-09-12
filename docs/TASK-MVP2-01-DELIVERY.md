# TASK-MVP2-01 — MVP2.0 分步 SOP 排查 交付记录

Status: 已交付（2026-09-13）。Owner: 开发子代理（kimi-for-coding, high）。分支: `task/mvp2-01-sop`。集成: 父代理。

## 实现清单

### 排查会话状态机与结构化 SOP（新模块 lib/sop/）
- `lib/sop/types.ts`：SopDocument / SopStep / SopBranch 版本化文档契约。
- `lib/sop/documents.ts`：受版本管理的 SOP 目录，3 个 ACTIVE 场景
  （SOP-WO-APPROVAL-001 工单停留审批、SOP-LEDGER-EXPORT-001 台账导出
  无权限/失败、SOP-INCIDENT-STALL-001 故障申报停滞），与合成数据真实
  关联（WO20260001、U10023/U10045:EquipFlow、INC20260904001、
  K002/K003/K005/K006）。WO-APPROVAL 保留 v1.0(SUPERSEDED) 与
  v1.1(ACTIVE) 两个版本，验证版本锁定。
- `lib/sop/machine.ts`：纯函数状态机。状态
  ACTIVE / AWAITING_OBSERVATION / PAUSED / RESOLVED /
  EXITED_UNRESOLVED / ABORTED（终态区分"用户确认解决"与"退出/中止"）。
  职责：非法迁移拒绝（SopStateError 带 code）、单步重试上限
  （UNCLEAR/UNABLE 计数，maxAttemptsPerStep）、总步数上限（每次推进
  追加呈现记录，maxSteps 退出）、requestId 幂等（重复提交 DUPLICATE
  不推进）、已确认步骤防重推（REPEAT_STEP）、分支目标校验（
  branchCondition 必须命中当前步骤声明分支，编造分支拒绝）、
  PAUSED 收到观察视为隐式继续、序列化/解析（parse 严格校验，
  snake_case 兼容）。
- `lib/sop/projections.ts`：API/UI 投影，当前步骤从锁定版本解析。
- `lib/sop/render.ts`：呈现层文案组合（步骤呈现、暂停/恢复回执、
  未解决小结：已查事实/已做步骤/观察记录/未知项/建议下一步）。用户
  观察一律标注"用户观察，未经系统验证"；未解决小结只表达"已生成材
  料"，不宣称解决。

### Agent 集成（真实模型驱动，无 case-phrase 分支）
- `lib/agent/types.ts`：MODEL_TASKS += SOP_STEP_DECISION；
  TroubleshootingState/SopObservationRecord/SopStepExecution 契约；
  AGENT_ACTIONS += SOP_GUIDE；OpsAgentState.troubleshooting 与
  meta.requestId（幂等键）；RecentCheckpoint.troubleshooting。
- `lib/agent/model.ts`：SOP_STEP_DECISION 结构化 schema 与
  parseSopStepDecision 解析器（严格字段校验）。
- `lib/agent/prompts.ts`：sopDecisionMessages（锁定会话状态、声明
  分支条件、SOP 目录、决策规则）；decisionMessages 支持 sop_hint。
- `lib/agent/graph.ts`：新节点 sop_decide（SOP_STEP_DECISION 结构化
  调用 + applySopDecision 状态机校验）与 present_sop_update（代码呈现，
  无模型调用）；路由：进行中/暂停会话 → sop_decide；新问题由
  ACTION_DECISION 显式选择 SOP_GUIDE 进入；策略拒绝安全回退常规路径
  （sopNoMatch 提示防止 SOP_GUIDE 空转）；终态语义 RESOLVED→task
  RESOLVED、EXITED_UNRESOLVED→task CLOSED、进行中→WAITING_USER。
- 只读边界保持：Agent 不替用户执行修复；观察来自用户。

### 持久化（复用 conversation_checkpoints，无 schema 变更/迁移）
- checkpoint_json 承载排查会话（64KB 预算内，实际 <2KB）。
- `lib/server/persistence/validation.ts`：canonicalCheckpoint 增加
  troubleshooting 强校验——缺失=null（旧 checkpoint 兼容），损坏=
  ConversationDataIntegrityError（fail closed）。
- `lib/server/runtime.ts`：checkpointFromState 写入会话；
  createInitialState 恢复会话；previousResolution 对
  EXITED_UNRESOLVED 保持 UNRESOLVED（历史诚实）；publicResponse 携带
  troubleshooting 投影。
- `lib/server/projections.ts`：线程详情 checkpoint 投影带排查摘要。
- 刷新/重进恢复：UI 从线程 checkpoint 恢复会话，继续排查不重复推进
  已确认步骤（graph-sop 测试覆盖）。

### API / UI
- `lib/ui-api.ts`：UiTroubleshooting 类型与归一化（chat 响应 + 线程
  详情 checkpoint 双入口）、节点进度标签（排查步骤决策/呈现排查进展）。
- `components/opsmind/SopPanel.tsx`（新）：步骤卡片（序号/总数、指令、
  预期观察）、快捷反馈（已完成/问题仍在/无法执行）、暂停/继续按钮、
  会话状态徽标（排查中/等待反馈/已暂停/已解决/未解决结束/已中止 +
  退出原因）；提交中禁用（配合 requestId 幂等与租约冲突保护）。
- `components/opsmind/ChatWorkspace.tsx`：接入面板（发送响应/打开线程
  恢复/新会话清除）。
- `components/opsmind/RunInspector.tsx`：SOP_STEP_DECISION 任务标签。
- `app/globals.css`：面板样式（近白内容、单一蓝色强调、克制动效、
  reduced-motion 兼容）。

### 配置
- `lib/config/contracts.ts`：CONFIG_MODEL_TASKS += SOP_STEP_DECISION
  （Prompt 配置页可配置排查决策提示词）。
- `lib/server/config/source-prompts.ts`：SOP_STEP_DECISION 业务提示词
  （含来源/适配记录）与 ACTION_DECISION 的 SOP_GUIDE 路由指引（三类
  SOP 场景优先 SOP_GUIDE；可先 SEARCH 一次同一问题域，之后必须
  SOP_GUIDE，不得直接 REPLY 结束排查请求）；LEGACY_BUILTIN_V1_PROMPTS
  补最小占位（冻结语义不变）。

### 测试
- `tests/sop/machine.test.ts`（16 例）：状态机迁移与非法迁移拒绝、
  分支/默认推进、编造分支拒绝、requestId 幂等、单步上限退出、总步数
  上限退出（分支环）、终点步骤等待确认、暂停/继续/中止/退出、版本
  锁定（锁定 v1.0 不受 ACTIVE v1.1 影响）、序列化往返与畸形拒绝。
- `tests/sop/graph-sop.test.ts`（8 例）：真实 executeChat + mock 模型
  端到端——正常解决（跨 5 轮 checkpoint 恢复、不重复推进）、分支路径、
  无法执行退出（CLOSED + UNRESOLVED 历史诚实）、用户主动退出、暂停/
  继续、中途换问题（ABORT + 常规路径回答新问题）、重复提交保护、
  非法决策安全回退、trace 可见性。
- `tests/sop/checkpoint.test.ts`（4 例）：canonicalCheckpoint 往返、
  旧 checkpoint 兼容、损坏 fail closed、snake_case 兼容。
- `tests/sop/eval-sop.test.ts`（1 例）：脚本化自测跑通 runner + D1 +
  新断言端到端。
- `tests/helpers/node-test-adapter.ts` + `vitest.config.ts`（新）：
  使 `npx vitest run` 可执行既有 node:test 风格套件（见偏离说明）。

### 回归体系
- `lib/eval/types.ts` / `assertions.ts` / `runner.ts`：新增断言类型
  sop_status_in / sop_step_recorded / sop_version_locked；runner 每轮
  从线程 checkpoint 记录排查快照进 turn record。
- `evals/regression-v2.json`（新）：suite_version 2.0，冻结保留 v1
  全部 28 例，新增 6 个 M20-SOP 用例（正常解决/声明分支/无法执行退出/
  中途换问题/暂停继续/用户主动退出），全部使用新断言并有冻结
  expected_behavior。
- 基线修复（两处既有失败，与本特性无关）：
  tests/regression/assertions.test.ts 一个失败回合的 fixture 继承了
  健康回合的 executedTools（fixture bug，已修正）；
  tests/config/shared-prompts.test.ts 适配计数随第 8 个任务更新。

## 偏离说明
1. **进入 SOP 的路由**：任务卡建议"DIAGNOSE 即进入 SOP 决策"。实现改
   为 ACTION_DECISION 显式选择新动作 SOP_GUIDE（任务卡允许的
   "扩展 ACTION_DECISION"方案）。原因：既有 golden 流与 28 例回归大量
   使用 DIAGNOSE 表达普通诊断查询，直接改路由会让所有这类查询多付一
   次模型调用并改变冻结 trace；SOP_GUIDE 显式路由使 MVP1 路径字节级
   不变，无 SOP 匹配时经 sopNoMatch 提示安全回退。
2. **无 DB 迁移**：排查状态完全落在 checkpoint_json（任务卡明确允许
   的复用方式），db/schema.ts 与 drizzle/ 无变更。
3. **测试运行器**：仓库 37 个测试文件均为 node:test 风格，而验收命令
   是 `npx vitest run`。新增 vitest.config.ts（隔离 vinext/Cloudflare
   插件链）与 tests/helpers/node-test-adapter.ts（node:test API →
   vitest 适配，含 t.mock.timers 与每测试自动重置），`npx vitest run`
   现可完整执行全套件。vitest 以 /tmp 独立前缀安装并经
   node_modules 符号链接引入（npm 安装触发 arborist semver bug），
   未改动 package.json。
4. **未解决摘要复用呈现节点**：未单独新增 HANDOFF 模型调用，
   EXITED_UNRESOLVED 的摘要由代码按会话状态组合（事实/步骤/观察均来自
   结构化记录），模型仅产出 unknowns 与 guidance。

## 验证命令与结果（实际运行）
- `npx vitest run`：250 passed | 2 skipped（2 个跳过为
  OPSMIND_RUN_FORMAT_MODEL_COMPARE / live opt-in 用例，需显式开启）。
- `npm run lint`（oxlint）：0 错误。
- `npm run build`（vinext build）：通过。
- 真实模型冒烟（DeepSeek，.dev.vars key，携带 builtin 配置，
  executeChat 端到端 5 轮）：SOP_GUIDE→START 锁定 v1.1 → 逐步观察
  推进 → 命中"审批人无权限"分支进 S5 → 用户确认 RESOLVED；回复中
  用户观察均标注"未经系统验证"。（冒烟脚本为临时文件，已删除。）

## 遗留限制
1. SOP 目录为代码内置（3 场景），与知识文档通过 knowledgeDocumentId
   关联；排查中知识更新不影响锁定版本，但 MVP2.0 没有 SOP 文档的
   运行时编辑/发布入口。
2. 暂停/继续经自然语言触发（"暂停排查"/"继续排查"或面板按钮文案），
   未提供独立控制 API；重复提交保护依赖 requestId 幂等 + 会话租约 +
   UI 禁用三件套，同一文本跨不同 requestId 的重复观察会被当作新观察
   记录（并受已确认步骤防重推保护）。
3. 未解决小结的"已查事实"来自会话 checkpoint 的 confirmedFacts（此前
   各 run 的证据摘要），不是当前 run 的系统证据；呈现措辞已区分系统
   事实与用户观察。
4. ABORTED/EXITED 会话保留在线程 checkpoint 中供 UI 展示；一线程同时
   只有一个会话槽，新排查启动会覆盖旧终态会话（聊天历史保留）。
5. vitest 运行依赖 /tmp/opsmind-vitest 独立安装（npm bug 规避），机器
   重启后需重建（npm install --prefix /tmp/opsmind-vitest vitest@3.2.7
   并恢复 node_modules/vitest 与 node_modules/.bin/vitest 符号链接）。
