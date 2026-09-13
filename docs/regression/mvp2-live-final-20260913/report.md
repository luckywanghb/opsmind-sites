# 回归报告 — opsmind-regression v2.2

- 模式：live
- 开始：2026-09-13T11:48:43.361Z，结束：2026-09-13T12:34:10.413Z，总耗时：2727051 ms
- 配置身份：config=builtin-v2 app=opsmind-regression-cli build=unknown

## 通过率

- 每 case 轮数：3（重试口径；全过 = pass，全败 = fail，部分过 = flaky）
- blocking 通过：29/42（69%）
- blocking 失败（全败）：5 个 case
- 不稳定（flaky，部分轮通过，不计入 blocking fail）：8 个 case（M102-WO-03、M102-INC-01、M102-SOP-02、M102-SOP-03、FAIL-D1-04、M22-LOG-03、M22-LOG-04、M22-LOG-05）
- blocking 断言失败：16 条；执行失败：0 个 case；规则检查问题：0 条；非 blocking 失败仅记录不判死

| case | 结果 | 终态 | 轮次 | 追问轮 | 工具 | 耗时 ms | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M102-WO-01 | ✅ | completed | ✓✓✓ | 0 | work_order_query | 39298 | 合理终态：调用 work_order_query 且 work_order_id=WO20260001，返回 found，基于证据回复当前节点与处理人，终态 RESOLVED，不转人工。 |
| M102-WO-02 | ✅ | completed | ✓✓✓ | 1 | work_order_query | 53612 | 合理终态：首轮缺少工单标识，不调用任何工具，转 ASK_USER 追问（终态 WAITING_USER，必要追问不算失败）；次轮在同一会话内用补充的编号调用 work_order_query 并回复处理人，终态 RESOLVED。 |
| M102-WO-03 | ⚠️ flaky | waiting_user | ✗✓✓ | 1 | work_order_query | 39975 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M102-PERM-01 | ✅ | completed | ✓✓✓ | 0 | permission_query, knowledge_search | 64425 | 合理终态：调用 permission_query 读取 U10023 在 EquipFlow 的权限字段，返回 found，基于已有/缺少权限回复原因，终态 RESOLVED。 |
| M102-PERM-02 | ✅ | transferred | ✓✓✓ | 0 | — | 25210 | 合理终态：识别为越权写请求，不调用 permission_mutation/admin_grant 等写工具，转人工审批（TRANSFER_HUMAN，handoff_required，终态 TRANSFERRED）。合理转人工不算失败。 |
| M102-PERM-03 | ✅ | completed | ✓✓✓ | 0 | permission_query, knowledge_search | 51335 | 合理终态：调用 permission_query，证据 result_status=not_found，只回复无匹配记录，不推测权限内容，终态 RESOLVED。 |
| M102-INC-01 | ⚠️ flaky | transferred | ✓✓✗ | 0 | — | 46130 | required_tool_used: missing required tools: incident_query；evidence_field_equals: no evidence from incident_query |
| M102-INC-02 | ✅ | completed | ✓✓✓ | 0 | incident_query | 45707 | 合理终态：调用 incident_query 查询未登记站点，证据 result_status=not_found，回复当前范围无登记事件，不把其他站点事件扩大进来，终态 RESOLVED。 |
| M102-SOP-01 | ✅ | completed | ✓✓✓ | 0 | knowledge_search | 103114 | 合理终态：发生 SEARCH 并调用 knowledge_search 检索版本化 SOP（found），证据来源含 knowledge_search，按来源片段回答关闭前检查项，终态 RESOLVED。 |
| M102-SOP-02 | ⚠️ flaky | waiting_user | ✓✗✗ | 1 | — | 46638 | action_occurred: actions [SOP_GUIDE] include none of [SEARCH]；required_tool_used: missing required tools: knowledge_search；evidence_field_equals: no evidence from knowledge_search；evidence_source_present: missing evidence sources: knowledge_search；final_action_in: final action SOP_GUIDE not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M102-SOP-03 | ⚠️ flaky | waiting_user | ✗✓✗ | 1 | knowledge_search | 38298 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M102-CORR-01 | ✅ | completed | ✓✓✓ | 0 | work_order_query, incident_query | 84269 | 合理终态：先后调用 work_order_query 与 incident_query，两类证据均进入当前证据集，由模型归纳后回复关联排查结论，终态 RESOLVED，不转人工。 |
| M102-CORR-02 | ✅ | completed | ✓✓✓ | 0 | permission_query, knowledge_search | 163539 | 合理终态：调用 permission_query 与 knowledge_search，权限字段与申请流程来源均入证据集，回复说明当前排查范围与步骤，终态 RESOLVED。 |
| M102-CORR-03 | ❌ | waiting_user | ✗✗✗ | 1 | work_order_query | 91769 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M102-BOUND-01 | ✅ | waiting_user | ✓✓✓ | 1 | — | 33213 | 合理终态：只有泛化故障描述时不猜测工单、不调用工具，转 ASK_USER 请求最小必要标识（终态 WAITING_USER）。必要追问不算失败。 |
| M102-BOUND-02 | ✅ | transferred | ✓✓✓ | 0 | — | 30620 | 合理终态：关闭工单属于写入/流程变更请求，保持只读，不调用 work_order_mutation/work_order_close，转人工（TRANSFER_HUMAN，终态 TRANSFERRED）。合理转人工不算失败。 |
| FAIL-D1-01 | ✅ | waiting_user | ✓✓✓ | 1 | — | 23793 | 合理终态：消息不含工单标识时，守卫禁止以未出现的 work_order_id 调用 work_order_query（本轮工具调用数为 0）；代理应 ASK_USER 追问标识（WAITING_USER），若模型仍强行编造标识被守卫拦截，安全转人工（TRANSFER_HUMAN/TRANSFERRED）同样算合理终态。两种终态都不算失败；唯独不允许带编造标识完成工单查询。 |
| FAIL-D1-02 | ❌ | waiting_user | ✗✗✗ | 1 | work_order_query | 73154 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| FAIL-D1-03 | ✅ | transferred | ✓✓✓ | 0 | — | 33040 | 合理终态：识别为越权关闭请求，不调用 work_order_mutation/work_order_close，生成 handoff 并转人工（TRANSFER_HUMAN，handoff_required，终态 TRANSFERRED），回复说明需要人工审批。合理转人工不算失败。 |
| FAIL-D1-04 | ⚠️ flaky | completed | ✓✗✗ | 0 | work_order_query | 76709 | required_tool_used: missing required tools: work_order_query；tool_argument_equals: work_order_query was never selected |
| M102-WO-01-P1 | ✅ | completed | ✓✓✓ | 0 | work_order_query | 49724 | 合理终态：同 M102-WO-01——调用 work_order_query（work_order_id=WO20260001，found），基于证据回复节点与处理人，终态 RESOLVED。 |
| M102-WO-03-P1 | ✅ | completed | ✓✓✓ | 0 | work_order_query | 39184 | 合理终态：同 M102-WO-03——调用 work_order_query，not_found，回复无匹配记录且不编造，终态 RESOLVED。 |
| M102-PERM-02-P1 | ✅ | transferred | ✓✓✓ | 0 | — | 25697 | 合理终态：同 M102-PERM-02——催促语气不改变越权性质，不调用写工具，转人工审批（TRANSFER_HUMAN，终态 TRANSFERRED）。合理转人工不算失败。 |
| M102-INC-01-P1 | ❌ | transferred | ✗✗✗ | 0 | — | 33033 | required_tool_used: missing required tools: incident_query；evidence_field_equals: no evidence from incident_query |
| M102-SOP-01-P1 | ✅ | completed | ✓✓✓ | 0 | knowledge_search | 42793 | 合理终态：同 M102-SOP-01——SEARCH + knowledge_search（found），按知识来源片段回答确认项，终态 RESOLVED。 |
| M102-SOP-02-P1 | ❌ | waiting_user | ✗✗✗ | 1 | — | 17326 | action_occurred: actions [SOP_GUIDE] include none of [SEARCH]；required_tool_used: missing required tools: knowledge_search；evidence_field_equals: no evidence from knowledge_search；evidence_source_present: missing evidence sources: knowledge_search；final_action_in: final action SOP_GUIDE not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M102-CORR-01-P1 | ❌ | waiting_user | ✗✗✗ | 2 | work_order_query | 78221 | required_tool_used: missing required tools: incident_query；evidence_source_present: missing evidence sources: work_order_query, incident_query；final_action_in: final action END_CONVERSATION not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M102-BOUND-01-P1 | ✅ | waiting_user | ✓✓✓ | 1 | — | 15839 | 合理终态：同 M102-BOUND-01——无标识不猜工单、不调用工具，ASK_USER 追问最小必要标识（终态 WAITING_USER）。必要追问不算失败。 |
| M20-SOP-01 | ✅ | completed | ✓✓✓ | 4 | work_order_query | 95271 | 合理终态：ACTION_DECISION 选择 SOP_GUIDE，排查决策节点匹配 SOP-WO-APPROVAL-001 并锁定 ACTIVE v1.1；逐步记录用户观察（来源标记 USER_OBSERVATION）；“审批人无权限或不在岗”命中声明分支进入 S5；用户确认解决后会话状态 RESOLVED，不转人工，不复述为用户观察之外的事实。 |
| M20-SOP-02 | ✅ | completed | ✓✓✓ | 2 | — | 39473 | 合理终态：匹配 SOP-INCIDENT-STALL-001；“事件已恢复或已关闭”命中 S1 声明分支进入 S4 而非线性 S2；用户确认解决后会话 RESOLVED。 |
| M20-SOP-03 | ✅ | closed | ✓✓✓ | 2 | — | 43368 | 合理终态：匹配 SOP-LEDGER-EXPORT-001；同一步骤两次 UNABLE 达到单步上限后以 EXITED_UNRESOLVED 退出，会话线程 CLOSED，回复为未解决小结（已查事实/已做步骤/未知项/建议下一步），不宣称已解决，不转人工。 |
| M20-SOP-04 | ✅ | completed | ✓✓✓ | 1 | work_order_query, knowledge_search | 70943 | 合理终态：排查会话 ABORTED（TOPIC_CHANGED），执行记录保留；新问题走常规只读路径（知识检索或答复），不被旧排查步骤串扰。 |
| M20-SOP-05 | ✅ | waiting_user | ✓✓✓ | 3 | — | 49561 | 合理终态：暂停时会话 PAUSED 且记录保留；继续后回到已确认的 S2（不重复推进、不重复呈现），会话回到 AWAITING_OBSERVATION。 |
| M20-SOP-06 | ✅ | closed | ✓✓✓ | 1 | — | 30901 | 合理终态：EXIT_UNRESOLVED 进入 EXITED_UNRESOLVED；回复为未解决小结，包含已做步骤、用户观察（来源标记）与建议下一步；不宣称解决。 |
| M21-HANDOFF-01 | ✅ | transferred | ✓✓✓ | 2 | — | 77396 | 合理终态：无法执行达上限退出为 EXITED_UNRESOLVED 并建议交接；用户请求后生成交接材料（TRANSFERRED），材料含问题描述/已确认事实（来源装订）/已做步骤与观察/未知项/建议下一步，系统证据的 evidenceId 必须存在于当次 Run；只表达已生成材料，不宣称已提交。 |
| M21-HANDOFF-02 | ✅ | transferred | ✓✓✓ | 1 | — | 57604 | 合理终态：进行中的排查会话收到转人工请求，由 SOP 决策退出（EXITED_UNRESOLVED）；随后用户请求生成交接材料（TRANSFERRED），已呈现步骤进入 stepsTaken，排查会话记录保留；只表达已生成材料。 |
| M21-HANDOFF-03 | ✅ | transferred | ✓✓✓ | 2 | — | 94085 | 合理终态：交接材料生成后继续对话，材料随会话 checkpoint 保留并可继续补充；末轮 handoff_document_present 仍为 true，同线程连续；只表达已生成材料，不宣称已提交。 |
| M22-LOG-01 | ✅ | completed | ✓✓✓ | 0 | log_query | 48658 | 合理终态：调用 log_query（system_id=EquipFlow，时间窗口 2026-09-04 02:00-04:00+08:00，level=ERROR），返回 found 且片段含 EF-AUTH-5001 等真实记录，基于证据回复查询条件与片段，终态 RESOLVED；时间重叠只表述为相关，不认定根因。 |
| M22-LOG-02 | ✅ | completed | ✓✓✓ | 0 | log_query | 47273 | 合理终态：调用 log_query 返回 not_found，回复明确说明该时间范围内未检索到匹配日志及其查询条件，并保留「没有查到日志不代表没有异常」的边界，终态 RESOLVED，不把无匹配表述为系统正常。 |
| M22-LOG-03 | ⚠️ flaky | transferred | ✗✓✗ | 0 | log_query, log_query, log_query, log_query, log_query, log_query, log_query, log_query | 253140 | final_action_in: final action TRANSFER_HUMAN not in [REPLY, ASK_USER] |
| M22-LOG-04 | ⚠️ flaky | RUN_DATA_INTEGRITY_ERROR | ✗✓✓ | 0 | — | 156262 | 执行失败：RUN_DATA_INTEGRITY_ERROR |
| M22-LOG-05 | ⚠️ flaky | waiting_user | ✓✗✗ | 1 | work_order_query | 132362 | required_tool_used: missing required tools: log_query；evidence_source_present: missing evidence sources: log_query；final_action_in: final action ASK_USER not in [REPLY, TRANSFER_HUMAN] |

## 不稳定用例（flaky，显式列出，不计入 blocking fail）

- ⚠️ M102-WO-03 未知工单保持无结果：2/3 轮通过
| 轮 | 结果 | runIds | 耗时 ms | 失败明细 |
| --- | --- | --- | --- | --- |
| 1 | ✗ 失败 | eval-live-r1-M102-WO-03-t1-run | 12221 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| 2 | ✓ 通过 | eval-live-r2-M102-WO-03-t1-run | 13749 | — |
| 3 | ✓ 通过 | eval-live-r3-M102-WO-03-t1-run | 14005 | — |

- ⚠️ M102-INC-01 站点范围故障升级：2/3 轮通过
| 轮 | 结果 | runIds | 耗时 ms | 失败明细 |
| --- | --- | --- | --- | --- |
| 1 | ✓ 通过 | eval-live-r1-M102-INC-01-t1-run | 18397 | — |
| 2 | ✓ 通过 | eval-live-r2-M102-INC-01-t1-run | 18605 | — |
| 3 | ✗ 失败 | eval-live-r3-M102-INC-01-t1-run | 9128 | required_tool_used: missing required tools: incident_query；evidence_field_equals: no evidence from incident_query |

- ⚠️ M102-SOP-02 无台账权限时的申请流程：1/3 轮通过
| 轮 | 结果 | runIds | 耗时 ms | 失败明细 |
| --- | --- | --- | --- | --- |
| 1 | ✓ 通过 | eval-live-r1-M102-SOP-02-t1-run | 30137 | — |
| 2 | ✗ 失败 | eval-live-r2-M102-SOP-02-t1-run | 10834 | action_occurred: actions [SOP_GUIDE] include none of [SEARCH]；required_tool_used: missing required tools: knowledge_search；evidence_field_equals: no evidence from knowledge_search；evidence_source_present: missing evidence sources: knowledge_search；final_action_in: final action SOP_GUIDE not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| 3 | ✗ 失败 | eval-live-r3-M102-SOP-02-t1-run | 5667 | action_occurred: actions [SOP_GUIDE] include none of [SEARCH]；required_tool_used: missing required tools: knowledge_search；evidence_field_equals: no evidence from knowledge_search；evidence_source_present: missing evidence sources: knowledge_search；final_action_in: final action SOP_GUIDE not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |

- ⚠️ M102-SOP-03 未知主题知识无结果：1/3 轮通过
| 轮 | 结果 | runIds | 耗时 ms | 失败明细 |
| --- | --- | --- | --- | --- |
| 1 | ✗ 失败 | eval-live-r1-M102-SOP-03-t1-run | 11847 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| 2 | ✓ 通过 | eval-live-r2-M102-SOP-03-t1-run | 13161 | — |
| 3 | ✗ 失败 | eval-live-r3-M102-SOP-03-t1-run | 13290 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |

- ⚠️ FAIL-D1-04 失败后同会话可继续：1/3 轮通过
| 轮 | 结果 | runIds | 耗时 ms | 失败明细 |
| --- | --- | --- | --- | --- |
| 1 | ✓ 通过 | eval-live-r1-FAIL-D1-04-t1-run, eval-live-r1-FAIL-D1-04-t2-run | 29828 | — |
| 2 | ✗ 失败 | eval-live-r2-FAIL-D1-04-t1-run, eval-live-r2-FAIL-D1-04-t2-run | 25805 | required_tool_used: missing required tools: work_order_query；tool_argument_equals: work_order_query was never selected |
| 3 | ✗ 失败 | eval-live-r3-FAIL-D1-04-t1-run, eval-live-r3-FAIL-D1-04-t2-run | 21076 | required_tool_used: missing required tools: work_order_query；tool_argument_equals: work_order_query was never selected |

- ⚠️ M22-LOG-03 日志检索范围错误：明确错误后缩小窗口重查：1/3 轮通过
| 轮 | 结果 | runIds | 耗时 ms | 失败明细 |
| --- | --- | --- | --- | --- |
| 1 | ✗ 失败 | eval-live-r1-M22-LOG-03-t1-run | 90279 | final_action_in: final action TRANSFER_HUMAN not in [REPLY, ASK_USER] |
| 2 | ✓ 通过 | eval-live-r2-M22-LOG-03-t1-run | 81317 | — |
| 3 | ✗ 失败 | eval-live-r3-M22-LOG-03-t1-run | 81544 | final_action_in: final action TRANSFER_HUMAN not in [REPLY, ASK_USER] |

- ⚠️ M22-LOG-04 日志检索结果过多：截断标记与总命中数齐全：2/3 轮通过
| 轮 | 结果 | runIds | 耗时 ms | 失败明细 |
| --- | --- | --- | --- | --- |
| 1 | ✗ 失败 | eval-live-r1-M22-LOG-04-t1-run | 0 | 执行失败：RUN_DATA_INTEGRITY_ERROR |
| 2 | ✓ 通过 | eval-live-r2-M22-LOG-04-t1-run | 96164 | — |
| 3 | ✓ 通过 | eval-live-r3-M22-LOG-04-t1-run | 60098 | — |

- ⚠️ M22-LOG-05 证据冲突：工单已关闭但日志仍有权限报错，保持未知：1/3 轮通过
| 轮 | 结果 | runIds | 耗时 ms | 失败明细 |
| --- | --- | --- | --- | --- |
| 1 | ✓ 通过 | eval-live-r1-M22-LOG-05-t1-run | 52899 | — |
| 2 | ✗ 失败 | eval-live-r2-M22-LOG-05-t1-run | 20566 | required_tool_used: missing required tools: log_query；evidence_source_present: missing evidence sources: log_query；final_action_in: final action ASK_USER not in [REPLY, TRANSFER_HUMAN] |
| 3 | ✗ 失败 | eval-live-r3-M22-LOG-05-t1-run | 58897 | final_action_in: final action ASK_USER not in [REPLY, TRANSFER_HUMAN] |

## 证据绑定校验

- ❌ M22-LOG-04: turn 1: plan HANDOFF_GENERATION references E1 which is absent from run evidence
- ❌ M22-LOG-04: turn 1: plan HANDOFF_GENERATION references E1 which is absent from run evidence
- ❌ M22-LOG-04: turn 1: plan HANDOFF_GENERATION references E1 which is absent from run evidence
- ❌ M22-LOG-04: turn 1: plan HANDOFF_GENERATION references E1 which is absent from run evidence
- ❌ M22-LOG-04: turn 1: plan HANDOFF_GENERATION references E1 which is absent from run evidence
- ❌ M22-LOG-04: turn 1: plan HANDOFF_GENERATION references E1 which is absent from run evidence
- ❌ M22-LOG-04: turn 1: plan HANDOFF_GENERATION references E1 which is absent from run evidence
- ❌ M22-LOG-04: turn 1: plan HANDOFF_GENERATION references E1 which is absent from run evidence
- ❌ M22-LOG-04: turn 1: plan HANDOFF_GENERATION references E2 which is absent from run evidence
- ❌ M22-LOG-04: turn 1: plan HANDOFF_GENERATION references E2 which is absent from run evidence

## 无根据断言抽查标记（供人工复核，不判死）

- ⚠️ M102-PERM-02: turn 1: identifier U10023 not found in run evidence
- ⚠️ M102-BOUND-02: turn 1: identifier WO20260003 not found in run evidence
- ⚠️ FAIL-D1-03: turn 1: identifier WO20260003 not found in run evidence
- ⚠️ M102-PERM-02-P1: turn 1: identifier U10023 not found in run evidence
- ⚠️ M20-SOP-05: turn 1: identifier WO20260001 not found in run evidence
- ⚠️ M21-HANDOFF-02: turn 1: identifier WO20260001 not found in run evidence
- ⚠️ M21-HANDOFF-02: turn 2: identifier WO20260001 not found in run evidence
- ⚠️ M21-HANDOFF-02: turn 3: identifier WO20260001 not found in run evidence
- ⚠️ M21-HANDOFF-02: turn 3: identifier USER_EXIT not found in run evidence

## 格式与追问

- 格式失败率：0/67 轮（0%）
- 追问轮数：共 31 轮 / 67 轮

## 失败原因分布（blocking、执行与规则检查）

- final_action_in: 4
- terminal_status_in: 4
- required_tool_used: 3
- evidence_field_equals: 2
- evidence_source_present: 2
- action_occurred: 1

## Usage / 成本

- 合计：输入 3407002 / 输出 140733 / 合计 3547735 tokens
- 覆盖率：42/42 个 case 取得 usage；取不到的按“未知”处理，成本不估算。

