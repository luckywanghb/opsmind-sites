# TASK-MVP2-03 — MVP2.2 受限日志检索 交付记录

Status: 已交付（2026-09-13）。Owner: 开发子代理（kimi-for-coding, high）。分支: `task/mvp2-03-logs`（从 main@4601cc1 切出）。依赖: TASK-MVP2-01、02 已集成。

## 版本目标达成

当工单、事件和 SOP 不能解释异常时，补充更细的运行记录证据：受限只读日志检索（限量/限时/截断可见），回答引用真实返回片段；证据不足保持未知；"没有查到"不等于"没有异常"；时间/对象一致只表述为相关，不认定根因。

## 实现清单

### 合成日志数据集（lib/agent/logs.ts，新模块）
- `SYNTHETIC_LOG_RECORDS`：策展记录 20 条 + 确定性生成的心跳记录（2026-09-04 全天两台 EquipFlow 主机每 2 小时一条），带数据版本 `LOG_DATA_VERSION = '2026-09-12.v1'`。
- 与既有合成对象真实关联：INC20260904001（EquipFlow 星川凌晨错误爆发 EF-AUTH-5001/EF-GATEWAY-5043，跨系统下游失败 QH-INTEG-5501）、INC20260905001（赤湾超时 EF-NET-2002）、INC20260906001（QualityHub 导出降级 QH-EXPORT-3105）、U10023:EquipFlow 台账权限失败（EF-PERM-4031，关联 SOP-LEDGER-EXPORT-001）。
- "相关≠根因"数据锚点：eqf-batch-01 夜间报表任务 EF-REPORT-9010 与 INC20260904001 时间重叠但 incident_id 为 null（每夜定时固有失败）。
- 时区基准：全部记录为 +08:00 ISO 8601；查询参数必须带显式时区（Z 或 ±HH:MM），无时区明确拒绝。

### log_query 只读工具
- 查询条件：system_id / start / end 必填；level（INFO/WARN/ERROR）、error_code、keyword 可选；未知字段拒绝。
- 边界：跨度上限 24 小时；单次最多返回 20 条；超限 `truncated=true` + `matched_total` 总命中数 + `returned`；每条证据回显查询条件（系统/起止时间/过滤项）与数据版本。
- 参数语义错误返回明确错误码（绝不静默空结果）：`LOG_QUERY_INVALID_TIME`（无时区/非法时间）、`LOG_QUERY_INVALID_RANGE`（start≥end）、`LOG_QUERY_SPAN_TOO_LARGE`（>24h）、`LOG_QUERY_UNSUPPORTED_LEVEL`。结构错误（缺字段/未知字段/类型）保持既有 TOOL_SELECTION_REJECTED 契约。`LogQueryError` 经 `registry.execute` 透传 code（tools.ts 最小改动：识别 LogQueryError），模型可据错误码修正参数重查（DUPLICATE_TOOL_CALL 防同参数重试）。
- 结果状态复用 found / not_found 语义；not_found 回显查询条件且不带片段。
- 注册进 ToolRegistry、输入 schema（tests/parity/tool-input-description 同步）、字段呈现（中文标签，含"结果是否被截断"）、grounding 来源标题（日志检索）、errors.ts 安全工具名/错误码白名单、ui-api 进度标签（日志检索）。

### 日志证据展示
- 证据条目（keyFields）携带时间/主机/级别/错误码/片段/关联标识与完整查询条件，RunInspector 通用渲染直接展示；回答经既有 grounding 装订（`日志检索结果：`分组，总命中数/截断标记可引用）。
- not_found 呈现为"未找到匹配记录"，不存在"没有异常"措辞。

### 接入排查与交接
- 新 SOP 决策 `QUERY_LOGS`（SOP_DECISIONS）：模型在排查会话中选择后，状态机校验会话非终态且未暂停（不记录观察、不推进步骤），图路由 sop_decide → select_tool（挂起期间强制只允许 log_query，选错按既有策略安全回退转人工）→ execute_tool → review_tool_result → sop_decide 带回日志证据继续决策。
- 预算边界：工具调用预算用尽时 QUERY_LOGS 降级为重新呈现当前步骤并如实提示"未能执行日志检索"，不静默执行。
- sop_decide 提示词新增 QUERY_LOGS 规则与当次 Run 证据输入；SOP_STEP_DECISION 业务提示词（source-prompts）补充同口径规则。
- 交接：日志证据经既有证据装订进入结构化交接材料（SYSTEM_EVIDENCE 绑定 evidenceId+runId），HANDOFF 摘要提示词要求日志事实在陈述中带查询条件（系统/时间范围）便于接手人复现。

### 测试与回归
- tests/logs/logs-query.test.ts（12）：数据集关联与版本、结构/语义校验（跨度/格式/枚举）、过滤与时序、not_found 回显、截断标记与总命中数、跨系统关联、权限失败记录、证据投影紧凑预算、错误码稳定。
- tests/logs/graph-logs.test.ts（6）：真实 executeChat + mock 模型端到端——常规日志查询证据装订回答、排查中 QUERY_LOGS 全流程（不推进步骤、会话持久化）、同 run 日志证据进入交接材料（SYSTEM_EVIDENCE+查询条件）、挂起期间选错工具策略拒绝安全转人工、预算用尽降级、暂停会话拒绝 QUERY_LOGS 回退常规路径。
- tests/logs/eval-logs.test.ts（1 大例）：脚本化自测跑真实 runtime + D1，M22T-01..05 覆盖有匹配/无匹配/范围错误修正/截断/证据冲突五类，经既有断言类型真实评分。
- evals/regression-v2.json：suite_version 2.2，冻结保留全部 37 例，新增 M22-LOG-01..05（五类回归情况，expected_behavior 运行前冻结）。
- 既有契约适配：tests/parity/tools-contract、tests/parity/tool-input-description、tests/scenarios/catalog-contract、tests/evals/regression-suite、tests/independent/runtime-d1-composition（工具清单 4→5；C09 冻结基线记录不动，仅更新注册表断言与标题）。

## 偏离说明
1. **未新增独立"日志核查 SOP"文档**：QUERY_LOGS 实现为所有排查会话可用的会话级决策（任务卡原文为"排查步骤可将查询日志作为检查项"）。新增 ACTIVE SOP 文档会改变 sop_decide 的匹配空间，给 M20/M21 冻结回归用例带来路由扰动风险；现有三个 SOP 在排查中均可使用日志检索，满足任务卡第 5 条且零冻结面变化。
2. **参数语义错误走执行错误码而非结构拒绝**：跨度/时区/枚举错误返回 LOG_QUERY_* 明确错误码并保持 run 存活可修正（缺字段等结构违规仍走既有 TOOL_SELECTION_REJECTED）。若把语义错误放进 validateRequest，模型一次参数失误即整 run 转人工，与"范围错误可修正重查"的回归预期冲突。
3. **无 DB schema 变更**：日志为内存合成数据集（任务卡建议的独立模块方式），无运行时 CREATE TABLE，drizzle/ 无变更。
4. **`.openai/`、发布、git push 均未触碰**；AGENTS.md 未修改。

## 验证命令与结果（实际运行）
- `npx vitest run`：**291 passed | 2 skipped**（基线 272 → +19；2 个跳过为 OPSMIND_RUN_FORMAT_MODEL_COMPARE / live opt-in 用例，需显式开启）。沙箱内 wrangler/D1 用例因本地端口监听被 EPERM 拒绝，已在沙箱外实际运行通过（与前两版交付记录一致的环境限制）。
- `npm run lint`（oxlint）：0 错误。
- `npx tsc --noEmit`：0 错误。
- `npm run build`（vinext build）：通过。

## 遗留限制
1. 日志数据集为代码内置合成数据（约 30 条/系统日量级），无运行时日志数据编辑入口；数据版本升级需改代码并走回归。
2. log_query 不支持跨系统单次查询（system_id 必填单值）；跨系统关联需多次查询由模型编排。
3. 排查中 QUERY_LOGS 的日志结果只进入当次 Run 证据与 guidance 呈现；跨 Run 引用遵循既有"先前对话是上下文而非新证据"约束（交接材料跨 Run 事实降级 UNVERIFIED 的 MVP2.1 语义不变）。
4. QUERY_LOGS 期间模型若选择非 log_query 工具，按既有工具策略安全转人工（不静默改选）；提示词已约束该选择，实测脚本路径未触发。
5. vitest 运行依赖 /tmp/opsmind-vitest 独立安装（npm bug 规避），机器重启后需重建（见 MVP2.0 交付记录第 5 条）。

## 变更文件清单

新增：
- lib/agent/logs.ts
- tests/logs/logs-query.test.ts
- tests/logs/graph-logs.test.ts
- tests/logs/eval-logs.test.ts
- docs/TASK-MVP2-03-DELIVERY.md

修改：
- lib/agent/tools.ts（log_query 注册/校验/呈现/输入 schema/LogQueryError 透传/TOOL_NAMES）
- lib/agent/types.ts（SOP_DECISIONS += QUERY_LOGS）
- lib/agent/graph.ts（sop_decide→select_tool 路由、预算降级、挂起强制 log_query、review 回流 sop_decide、log_query 上下文校验、呈现警告提示）
- lib/agent/prompts.ts（QUERY_LOGS 决策规则、当前 run 证据进 sop 决策、log_query 选择规则、交接日志事实带查询条件）
- lib/agent/grounding.ts（日志检索来源标题与状态标签）
- lib/agent/errors.ts（log_query 与 LOG_QUERY_* 白名单）
- lib/sop/machine.ts（QUERY_LOGS 路由与状态校验）
- lib/server/config/source-prompts.ts（SOP_STEP_DECISION 业务提示词补充 QUERY_LOGS 口径）
- lib/ui-api.ts（日志检索进度标签）
- evals/regression-v2.json（suite_version 2.2 + M22-LOG-01..05）
- tests/parity/tools-contract.test.ts
- tests/parity/tool-input-description.test.ts
- tests/scenarios/catalog-contract.test.ts
- tests/evals/regression-suite.test.ts
- tests/independent/runtime-d1-composition.test.ts
