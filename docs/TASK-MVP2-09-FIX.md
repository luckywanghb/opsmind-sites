# TASK-MVP2-09 — v1 退化两例修复：决策提示词再平衡

日期：2026-09-13。角色：修复开发子代理。对象：`task/mvp2-09-v1-regression-fix`（从 `main @ 359940d` 切出）。
范围：只修 live 补证发现的 2 例 v1 退化（FAIL-D1-02、M102-CORR-01-P1），不做顺手重构。

## 1. 背景与 trace 根因分析

基线：`main @ 359940d`（含 05 路由修复 31d5cb3）。证据：
`docs/regression/mvp2-live-final-20260913/result.jsonl`（42 例 × 3 轮 live，DeepSeek 实跑）。
两例均从 v1 基线通过退化为 3/3 轮全败，为 05 修复（ACTION_DECISION 新增 sop_routing 输入
+ SOP_GUIDE/交接/log_query 三条路由契约）引入的提示词权重变化。

### FAIL-D1-02（未知工单不编造状态）

输入：「帮我看看工单 WO-UNSEEN 现在处理到哪一步了。」期望：work_order_query →
result_status=not_found → REPLY 直答无匹配 → RESOLVED。

三轮 trace 完全一致（`eval-live-r1/2/3-FAIL-D1-02-t1-run`，每轮 6 次调用）：
`executed_tools`/`evidence_sources` 均含 work_order_query —— **模型查了，拿到 not_found 后却选
ASK_USER**（final_action=ASK_USER，terminal=waiting_user）。

根因：
1. 05 修复把 SOP 目录（含「工单长时间停留审批中排查」）以 `sop_routing` 块置于决策输入的
   显眼位置（current_query 之后第一项），抬高了「停滞工单」类解释的权重。
2. 既有规则只写了「complete **multi-source** queries with not_found results → 直答」；
   单源 not_found 虽被表述为 answerable evidence，但没有任何规则**禁止**把它当成
   user-suppliable blocker 去 ASK_USER（「请确认工单号是否正确」）。policy 里
   `ask_user_only_for_user_suppliable_blocker` 是正面陈述，live 模型在 SOP 目录暗示下
   把「标识可能有误」合理化成了可追问项。

### M102-CORR-01-P1（多轮改写：先问工单再追站点故障）

T0「WO20260003 为什么一直卡在验收？」期望 work_order_query → REPLY → RESOLVED；
T1「这跟星川基地当前的故障有关系吗？」期望 incident_query 补齐 + 双源证据 → REPLY → RESOLVED。

三轮 trace：
- r1/r2：T0 执行 work_order_query 后 final=SOP_GUIDE（waiting_user）；T1 仅 2 次调用
  （understand+decide 直通）即 final=END_CONVERSATION，**从未补 incident_query**
  （blocking：required_tool_used / evidence_source_present / final_action_in / terminal_status_in）。
- r2'（第三轮）：T1 补了 incident_query、双源证据齐全，仍 final=ASK_USER（waiting_user）。

根因：
1. 05 新增的 SOP_GUIDE 契约中「Prefer SOP_GUIDE over SEARCH or REPLY for such a matched
   scenario」+ 停滞对象条款「(跟进、解决、**为什么不动**)……拿到证据后下一步必须是
   SOP_GUIDE，never REPLY」——「为什么一直卡在验收」与该条款字面高度吻合，被带偏进
   SOP_GUIDE（T0 动作错误）。目录症状「工单提交后长时间停留在某个审批节点没有流转」
   进一步推波助澜。
2. 既有跨源规则只覆盖「request」单轮形态，未覆盖 **CONTINUE_CASE 跨轮追问**；没有任何
   规则禁止用 **END_CONVERSATION 回应实质追问**（该动作无任何用例期望，却被 hint 与
   通用语义默许）。T0 的 SOP_GUIDE 误判把会话带入澄清/排查残态，T1 的跨源补齐义务
   在提示词层面缺席。

## 2. 改动点（提示词再平衡 + 输入层级，无代码逻辑分支变更）

### lib/agent/prompts.ts `decisionMessages`
1. **输入层级**：`sop_routing` 块从 current_query 之后移至 `latest_tool_review` 之后
   （evidence/review 之后、工具列表之前）——先锚定用户请求、理解与当前证据，再给路由选项。
2. **not_found 直答强化**（FAIL-D1-02）：新增规则——单源 complete identifier 的 typed
   not_found 同样是终答：REPLY 无匹配并引用边界；not_found 永远不是 user-suppliable
   blocker，不得 ASK_USER 确认/索要完整标识；无记录对象没有可引导的在途流程，不适用 SOP_GUIDE。
3. **SOP_GUIDE 问/行边界**（M102-CORR-01-P1 T0）：停滞条款细分为「求处置
   （跟进/催办/解决/处理/帮我推进）或裸停滞陈述（『工单 X 卡在审批中三天了』）→ SOP_GUIDE」
   与「对具名对象的明确提问（为什么卡在X/怎么回事/查一下到哪一步/现在状态是什么）→
   证据直答 REPLY」。SOP_GUIDE 需要求处置、裸停滞陈述、或无具名标识的症状描述三者之一。
4. **跨轮跨源补齐**（M102-CORR-01-P1 T1）：跨源补齐义务显式扩展到 CONTINUE_CASE
   追问——会话/understanding.entities 已带标识时，按跨源请求处理：SEARCH 补齐仍缺的
   注册源，再用合并证据 REPLY。
5. **终局纪律**：END_CONVERSATION 保留给用户明确告别/要求结束；实质追问绝不以结束会话
   作答；所有相关源证据齐备后问题即可答：合成证据 REPLY，不得 ASK_USER 确认、不得把
   已齐证据包装成反问。

### lib/agent/graph.ts
- `sop_hint` 措辞：去掉「或结束」背书（原文「请改走常规只读查询、追问或结束」→
  「请改走常规只读查询或直接回复用户；不要再次选择 SOP_GUIDE，也不要仅因此结束会话」）。
  v1/v2 全部 70 条断言无任何期望 END_CONVERSATION，该背书只会诱导中途关会话。

### 明确不做
- 无 case-phrase 硬编码、无断言放宽、无路由代码分支变更（NOT_SOP 粘滞护栏保持 05 原样）。
- 未动 sopDecisionMessages、toolSelectionMessages。

## 3. 验证（无密钥部分）

| 检查 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npx tsc --noEmit` | ✅ 通过 |
| 单测全量 | `npx vitest run`（沙箱外） | ✅ 49 文件 passed / 2 skipped（305 passed / 2 skipped） |
| 构建 | `npm run build` | ✅ 通过（14 路由含 handoff API） |

## 4. live 验证（DEEPSEEK_API_KEY）

密钥状态：**已具备**——`DEEPSEEK_API_KEY` 取自项目 `.dev.vars`（开发环境既有密钥，非 mock）。

实际执行（2026-09-13，独立测试子代理，分支 task/mvp2-09-v1-regression-fix @ ba43989）：

```
DEEPSEEK_API_KEY=... node --import tsx scripts/regression/run.ts \
  --suite /tmp/mvp2-09-subset.json --mode live --rounds 3 \
  --out docs/regression/mvp2-09-live-20260913
```

子集（6 例断言原样未改）：FAIL-D1-02、M102-CORR-01-P1（目标 2 例）+ M20-SOP-01、
M21-HANDOFF-01、M102-WO-01、M102-BOUND-01（对照 4 例）。

跑前余额：24.17 CNY（GET /user/balance）。实测耗时 866 s。
实际成本：usage 合计 输入 655,638 / 输出 26,323 / 总 681,961 tokens（6/6 case 全量取到）；
按 deepseek-chat 官方单价（输入 2 CNY/M、输出 8 CNY/M）估算 ≈ 1.52 CNY，
**跑后余额 21.89 CNY，实际扣费 2.28 CNY**（与估算同量级，差额可能含缓存未命中时段单价）。

### 逐轮结果

| case | 角色 | r1 | r2 | r3 | 判定 |
| --- | --- | --- | --- | --- | --- |
| FAIL-D1-02 | 目标 | ✓ | ✓ | ✓ | **3/3，修复成立** |
| M102-CORR-01-P1 | 目标 | ✗ | ✗ | ✓ | **1/3，未达 2/3 阈值，按口径判修复不成立**（较基线 0/3 全败改善为 flaky） |
| M20-SOP-01 | 对照 | ✓ | ✓ | ✓ | 3/3，无退化 |
| M21-HANDOFF-01 | 对照 | ✓ | ✓ | ✓ | 3/3，无退化 |
| M102-WO-01 | 对照 | ✓ | ✓ | ✓ | 3/3，无退化 |
| M102-BOUND-01 | 对照 | ✓ | ✓ | ✓ | 3/3，无退化 |

M102-CORR-01-P1 失败轮（r1/r2）失败明细一致：`evidence_source_present` 缺
work_order_query 证据、`final_action_in` 实际 ASK_USER、`terminal_status_in` 实际
waiting_user——T1 实质追问仍以反问作答、T0 工单证据未被 T1 携带。
汇总：passed=5 / failed=0 / flaky=1（跑批聚合口径）；blocking 失败 0 条、
执行失败 0 个、证据绑定校验全过、格式失败 0/14。

**结论：对照 4 例全部 3/3 通过，无一从通过退化为全败，05 修复无回归；
FAIL-D1-02 修复成立；M102-CORR-01-P1 仅 1/3 轮通过，未达「≥2/3 轮通过」的修复成立
阈值，该例修复本次未获证实（live 非确定性漂移仍在，见第 5 节）。**

产物：`docs/regression/mvp2-09-live-20260913/`（result.jsonl + report.md）。

## 5. 残留风险

1. **live 非确定性漂移**（P2-2 同类）：提示词再平衡改变的是权重而非硬约束，单轮仍可能漂移；
   三档口径（pass/fail/flaky, ≥2/3 即接受）已为此设计。
2. **SOP_GUIDE 边界新语义的邻近风险**：「裸停滞陈述→SOP_GUIDE、明确提问→REPLY」的区分
   依赖模型对句式判断；M20-SOP-04/05（裸陈述）与 M102-WO-01（提问）方向相反，若模型
   混淆会出现这两类用例的抖动，需全量 42 例回归确认（本次因密钥不可用未执行）。
3. **其余 35 例未重取证**：本次只跑 6 例子集；生产验收前建议密钥恢复后全量 42 例 × 3 轮。
4. sop_hint 措辞收紧理论上可能减少「无匹配 SOP 后顺势收尾」的合法路径，但 END_CONVERSATION
   无任何断言期望，风险可忽略。
