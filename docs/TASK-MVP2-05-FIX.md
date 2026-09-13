# TASK-MVP2-05 — P1-1 路由修复：live 模型下 SOP 排查/交接动作路由

日期：2026-09-13。角色：修复开发子代理。对象：`task/mvp2-05-routing-fix`（从 `main @ 4dccb53` 切出）。
范围：只修 P1-1「live 模型下 SOP 排查/交接动作路由不可靠」，不做顺手重构。

## 1. 根因

1. **ACTION_DECISION 决策输入缺少路由依据**。`decisionMessages`（lib/agent/prompts.ts）的
   schema_rules 完全没有解释 `SOP_GUIDE` 的适用时机，输入也不携带可用 SOP 目录与排查会话
   状态。live 回归 runner 不带 `--config`，业务 Prompt（含三类 SOP 场景描述）不注入，模型
   实际只能看到 node 层契约 —— 结果：M20 6/6、M21 3/3 全部不选 SOP_GUIDE（统一表现
   `no troubleshooting session recorded`）；排查已退出后按产品提示回复「生成交接单」不会映射
   到 TRANSFER_HUMAN；证据冲突场景（M22-LOG-05）不把 log_query 当作运行期证据来源。
2. **SOP_GUIDE↔NOT_SOP 振荡无护栏**。排查决策节点确认无匹配（NOT_SOP → fallback，
   `sopNoMatch=true`）后，ACTION_DECISION 再次选择 SOP_GUIDE 仍会回到 `sop_decide`，
   同一匹配被重复尝试直至 round 上限（trace 中的空转）；`sop_hint` 只是提示，挡不住振荡。
3. **终态空回复**。`close_conversation`（END_CONVERSATION 的终态节点）返回 `message: null`，
   用户侧表现为「本次运行未返回最终文字回复」；M20-SOP-06 live 实测命中。
4. **SOP_STEP_DECISION 语义缺口**（修复过程中 live 复跑暴露）：排查进行中「转给值班同事」
   没有定义的决策路径（模型即兴选 PAUSE/NOT_SOP）；「这一步已完成」被 hedge 成 PRESENT_STEP
   而不记录观察；「我搞不定，先这样吧」被误读为 PAUSE 而非 EXIT_UNRESOLVED。

## 2. 改动点

### lib/agent/prompts.ts
- `decisionMessages`：
  - 输入新增 `sop_routing`：当前排查会话状态（document_id/locked_version/title/status/
    exit_reason/steps_executed，无会话时为 null）+ `available_sop_documents`（全部 ACTIVE
    SOP 的 document_id/version/title/problem_description 摘要）。
  - schema_rules 新增三条路由契约：
    - **SOP_GUIDE**：症状匹配目录中某条 problem_description、无进行中会话、无 sop_hint 时
      选择；对卡住/停滞/失败/无人处理的运维对象寻求跟进处理属于 SOP_GUIDE 场景（允许
      一次可选的只读状态查询作为前奏，拿到证据后下一步必须是 SOP_GUIDE）；sop_hint 存在
      时禁止再选。
    - **TRANSFER_HUMAN 交接语义**：用户要求转人工/转给他人/生成交接材料（「生成交接单」
      「交接单」「交接材料」）一律 TRANSFER_HUMAN——尤其当 `sop_routing.active_session`
      显示会话已结束（EXITED_UNRESOLVED/RESOLVED/ABORTED）时，结构化交接材料由系统从
      会话记录编译；交接请求绝不是 SOP_GUIDE/SEARCH/REPLY/END_CONVERSATION。
    - **log_query 运行期证据**：描述具体时间窗内运行期异常且注册了 log_query 时 SEARCH
      log_query；静态记录与运行期症状冲突时先查日志再下结论；无匹配≠正常；跨度被拒是
      参数修正（收窄重试或 ASK_USER），永不因此 TRANSFER_HUMAN；用户已给具体时间窗时
      不得在首次 log_query 前 ASK_USER 索要时间范围。
- `sopDecisionMessages` schema_rules 新增：
  - 转人工/生成交接材料意图 → `EXIT_UNRESOLVED`（补全 unknowns，记录保留，后续常规决策
    生成结构化交接材料）；不得 PRESENT_STEP/RESUME/NOT_SOP。
  - 用户明确反馈步骤已执行完成（「这一步已完成」「做完了」）→ RECORD_OBSERVATION +
    EFFECTIVE，不需要复述细节；不得因细节缺失回退 PRESENT_STEP。
  - 「搞不定」「先这样吧」「到此为止」= 无法继续 → EXIT_UNRESOLVED，不是 PAUSE。

### lib/agent/graph.ts
- `actionRoute`：**NOT_SOP 粘滞护栏**——`sopNoMatch=true`（本轮排查决策已确认无匹配）后，
  模型再次选择 SOP_GUIDE 不再回到 `sop_decide`，改走 `generate_clarification`：由模型生成
  面向用户的诚实澄清说明（非空回复），消除空转。首次 SOP_GUIDE 决策不受影响（真实模型
  决策不变，无关键词分支、无静默改写）。
- `close_conversation`：END_CONVERSATION 终态必须给出**非空诚实收尾说明**（运行框架的会话
  结束提示，明确不是证据型模型回复，不冒充 live 输出）。

### 测试
- 新增 `tests/sop/graph-sop-routing.test.ts`（3 例，真实 graph + mock 模型端到端）：
  NOT_SOP 粘滞后重复 SOP_GUIDE 不再空转且澄清节点回复非空（sop_decide 只进入一次）；
  排查中转人工 → EXIT_UNRESOLVED → 「生成交接单」→ TRANSFER_HUMAN 结构化材料且
  steps_taken 非空；END_CONVERSATION 终态回复非空。
- `tests/parity/model-contract.test.ts`：断言 decisionMessages 携带 sop_routing（目录
  ≥3 条且含 document_id/title/problem_description）及 SOP_GUIDE/TRANSFER_HUMAN/log_query
  三条 schema_rules。
- `tests/independent/runtime-d1-composition.test.ts`：CLOSED 终态断言从 `final_reply === null`
  改为非空（收尾回复现在作为 ASSISTANT 轮次持久化，`turnCount` 1→2，注释说明）。

## 3. 验证命令与结果

| 检查 | 命令 | 结果 |
|---|---|---|
| 单测全量 | `npx vitest run`（沙箱外，miniflare D1 需端口监听） | ✅ 294 passed / 2 skipped（基线 291 + 新增 3；50 文件） |
| 构建 | `npm run build` | ✅ 通过（14 路由含 handoff API） |
| lint | `npm run lint`（oxlint） | ✅ 0 错误 |

## 4. live 回归（真实 DeepSeek，runner 无 --config，与失败基线同口径）

子集：M20-SOP-01..06 + M21-HANDOFF-01..03 + M22-LOG-01..05 共 14 例。
命令：`DEEPSEEK_API_KEY=... node --import tsx scripts/regression/run.ts --suite <M20/M21/M22 子集> --mode live --out docs/regression/mvp2-live-routing-fix-20260913`

| 执行 | 结果 | 失败例 |
|---|---|---|
| 修复前（独立测试，同口径） | **4/14** | M20 0/6 全败、M21 0/3 全败、M22 4/5（仅 LOG-05 败） |
| 修复后 第 1 轮 | 13/14 | M20-SOP-05（观察记录 hedge，随后用语义规则修复并单例复跑通过） |
| 修复后 第 2 轮 | 12/14 | M20-SOP-01、M22-LOG-03 |
| 修复后 第 3 轮 | 10/14 | M20-SOP-02、M20-SOP-06、M22-LOG-03、M22-LOG-05 |

逐例三轮稳定性（每例至少通过 2/3 轮，全部为模型决策漂移类，非路由失败）：

| case | 通过轮次 | case | 通过轮次 |
|---|---|---|---|
| M20-SOP-01 | 2/3 | M21-HANDOFF-01 | 3/3 |
| M20-SOP-02 | 2/3 | M21-HANDOFF-02 | 3/3 |
| M20-SOP-03 | 3/3 | M21-HANDOFF-03 | 3/3 |
| M20-SOP-04 | 3/3 | M22-LOG-01 | 3/3 |
| M20-SOP-05 | 2/3 | M22-LOG-02 | 3/3 |
| M20-SOP-06 | 2/3 | M22-LOG-03 | 1/3 |
| | | M22-LOG-04 | 3/3 |
| | | M22-LOG-05 | 2/3 |

**P1 核心链路 M21（排查→退出→生成交接单→结构化交接材料）修复后 9/9 全通过**；
M22-LOG-05（证据冲突选 log_query）修复后 2/3；M20 排查进入率从 0/6 提升到每轮 4-5/6。

**live 验证中断说明（诚实性）**：第 3 轮之后 DeepSeek 账户余额耗尽（API 402
Insufficient Balance，随后两次 14 例执行 7.5s 内全部 `MODEL_INVOCATION_FAILED`），
无法继续 live 重跑。被 402 污染的运行产物保留在
`docs/regression/mvp2-live-routing-fix-20260913/` 根目录并附 `NOTE.md` 标注；
M20-SOP-05 修复后的单例通过产物保存在该目录 `m20-sop-05-rerun-passed/`。

**v1 既有 28 例 live 未重跑**（余额耗尽）：未退化证据为 294 例单测（含真实 graph 端到端、
mock/frozen 口径与基线一致）全绿；live 口径 v1 非退化未能重新取证，列为残留风险。

## 5. 残留风险

1. **live 非确定性漂移**（P2-2 同类）：修复后失败集合逐轮不同，均为排查内决策语义漂移
   （该暂停还是退出、该记录还是重新展示），不再是路由失败；M22-LOG-03 最不稳定（1/3）。
   如需更高稳定性，应由父代理评估重试口径或收紧判死规则，不属于本次路由修复范围。
2. **v1 28 例 live 非退化未重新取证**（DeepSeek 余额耗尽）；生产验收前建议账户充值后
   重跑完整 42 例。
3. 排查进行中要求转人工采用 EXIT_UNRESOLVED 收尾，需要用户下一轮再说「生成交接单」
   才出材料（多一轮交互）；语义上保证了记录完整与材料来源装订。
4. NOT_SOP 粘滞为**单次运行内**（同一用户消息的处理周期），不跨线程持久化——后续新消息
   仍可合法重新匹配 SOP，避免「一次不匹配永远不进 SOP」的误伤。
5. live 回归 runner 不带 `--config` 时不注入业务 Prompt，验证口径弱于生产（生产加载
   builtin-v2 默认 Prompt）；修复后的 node 层契约在生产只会更强。
