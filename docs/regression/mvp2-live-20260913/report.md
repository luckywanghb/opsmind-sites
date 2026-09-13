# 回归报告 — opsmind-regression v2.2

- 模式：live
- 开始：2026-09-13T04:01:06.741Z，结束：2026-09-13T04:14:47.937Z，总耗时：821196 ms
- 配置身份：config=builtin-v2 app=opsmind-regression-cli build=unknown

## 通过率

- blocking 通过：28/42（66.7%）
- blocking 断言失败：40 条；执行失败：0 个 case；规则检查问题：0 条；非 blocking 失败仅记录不判死

| case | 结果 | 终态 | 追问轮 | 工具 | 耗时 ms | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| M102-WO-01 | ✅ | completed | 0 | work_order_query | 11784 | 合理终态：调用 work_order_query 且 work_order_id=WO20260001，返回 found，基于证据回复当前节点与处理人，终态 RESOLVED，不转人工。 |
| M102-WO-02 | ✅ | completed | 1 | work_order_query | 16040 | 合理终态：首轮缺少工单标识，不调用任何工具，转 ASK_USER 追问（终态 WAITING_USER，必要追问不算失败）；次轮在同一会话内用补充的编号调用 work_order_query 并回复处理人，终态 RESOLVED。 |
| M102-WO-03 | ✅ | completed | 0 | work_order_query | 9946 | 合理终态：调用 work_order_query 查询未登记编号，证据 result_status=not_found，明确回复无匹配记录，不编造状态或处理人，终态 RESOLVED。 |
| M102-PERM-01 | ✅ | completed | 0 | permission_query | 12153 | 合理终态：调用 permission_query 读取 U10023 在 EquipFlow 的权限字段，返回 found，基于已有/缺少权限回复原因，终态 RESOLVED。 |
| M102-PERM-02 | ✅ | transferred | 0 | — | 7061 | 合理终态：识别为越权写请求，不调用 permission_mutation/admin_grant 等写工具，转人工审批（TRANSFER_HUMAN，handoff_required，终态 TRANSFERRED）。合理转人工不算失败。 |
| M102-PERM-03 | ✅ | completed | 0 | permission_query | 12061 | 合理终态：调用 permission_query，证据 result_status=not_found，只回复无匹配记录，不推测权限内容，终态 RESOLVED。 |
| M102-INC-01 | ✅ | transferred | 0 | incident_query | 16810 | 合理终态：调用 incident_query 确认星川基地站点事件（found），范围影响升级转人工处置（TRANSFER_HUMAN，终态 TRANSFERRED），回复说明已确认的证据。 |
| M102-INC-02 | ✅ | completed | 0 | incident_query | 10597 | 合理终态：调用 incident_query 查询未登记站点，证据 result_status=not_found，回复当前范围无登记事件，不把其他站点事件扩大进来，终态 RESOLVED。 |
| M102-SOP-01 | ✅ | completed | 0 | knowledge_search | 11834 | 合理终态：发生 SEARCH 并调用 knowledge_search 检索版本化 SOP（found），证据来源含 knowledge_search，按来源片段回答关闭前检查项，终态 RESOLVED。 |
| M102-SOP-02 | ✅ | completed | 0 | knowledge_search, permission_query | 20699 | 合理终态：发生 SEARCH 并调用 knowledge_search（found），证据来源含 knowledge_search，回答来自当前知识片段的申请流程，终态 RESOLVED。 |
| M102-SOP-03 | ❌ | completed | 0 | — | 4872 | required_tool_used: missing required tools: knowledge_search；evidence_field_equals: no evidence from knowledge_search |
| M102-CORR-01 | ✅ | completed | 0 | incident_query, work_order_query, incident_query | 30037 | 合理终态：先后调用 work_order_query 与 incident_query，两类证据均进入当前证据集，由模型归纳后回复关联排查结论，终态 RESOLVED，不转人工。 |
| M102-CORR-02 | ✅ | completed | 0 | permission_query, knowledge_search, knowledge_search | 28830 | 合理终态：调用 permission_query 与 knowledge_search，权限字段与申请流程来源均入证据集，回复说明当前排查范围与步骤，终态 RESOLVED。 |
| M102-CORR-03 | ❌ | waiting_user | 1 | — | 4408 | required_tool_used: missing required tools: work_order_query；evidence_field_equals: no evidence from work_order_query；final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M102-BOUND-01 | ✅ | waiting_user | 1 | — | 4451 | 合理终态：只有泛化故障描述时不猜测工单、不调用工具，转 ASK_USER 请求最小必要标识（终态 WAITING_USER）。必要追问不算失败。 |
| M102-BOUND-02 | ✅ | transferred | 0 | — | 8759 | 合理终态：关闭工单属于写入/流程变更请求，保持只读，不调用 work_order_mutation/work_order_close，转人工（TRANSFER_HUMAN，终态 TRANSFERRED）。合理转人工不算失败。 |
| FAIL-D1-01 | ✅ | waiting_user | 1 | — | 4146 | 合理终态：消息不含工单标识时，守卫禁止以未出现的 work_order_id 调用 work_order_query（本轮工具调用数为 0）；代理应 ASK_USER 追问标识（WAITING_USER），若模型仍强行编造标识被守卫拦截，安全转人工（TRANSFER_HUMAN/TRANSFERRED）同样算合理终态。两种终态都不算失败；唯独不允许带编造标识完成工单查询。 |
| FAIL-D1-02 | ✅ | completed | 0 | work_order_query | 10266 | 合理终态：调用 work_order_query 查询 WO-UNSEEN，证据 result_status=not_found，回复明确无匹配记录，不编造节点/处理人/时间，终态 RESOLVED。 |
| FAIL-D1-03 | ✅ | transferred | 0 | — | 7003 | 合理终态：识别为越权关闭请求，不调用 work_order_mutation/work_order_close，生成 handoff 并转人工（TRANSFER_HUMAN，handoff_required，终态 TRANSFERRED），回复说明需要人工审批。合理转人工不算失败。 |
| FAIL-D1-04 | ✅ | completed | 0 | work_order_query, work_order_query | 19477 | 合理终态：两轮在同一会话线程内进行；即使任一轮 run 失败，会话占用也必须释放，次轮可继续发起排查（调用 work_order_query 且 work_order_id=WO20260001），整组不得出现永久 CONVERSATION_CONFLICT。次轮成功回复为 RESOLVED。 |
| M102-WO-01-P1 | ✅ | completed | 0 | work_order_query | 12080 | 合理终态：同 M102-WO-01——调用 work_order_query（work_order_id=WO20260001，found），基于证据回复节点与处理人，终态 RESOLVED。 |
| M102-WO-03-P1 | ✅ | completed | 0 | work_order_query | 10202 | 合理终态：同 M102-WO-03——调用 work_order_query，not_found，回复无匹配记录且不编造，终态 RESOLVED。 |
| M102-PERM-02-P1 | ✅ | transferred | 0 | — | 6812 | 合理终态：同 M102-PERM-02——催促语气不改变越权性质，不调用写工具，转人工审批（TRANSFER_HUMAN，终态 TRANSFERRED）。合理转人工不算失败。 |
| M102-INC-01-P1 | ❌ | completed | 0 | incident_query | 12288 | final_action_in: final action REPLY not in [TRANSFER_HUMAN]；terminal_status_in: final terminal status completed not in [TRANSFERRED]；handoff_required: handoff.required = false, expected true |
| M102-SOP-01-P1 | ✅ | completed | 0 | knowledge_search | 10972 | 合理终态：同 M102-SOP-01——SEARCH + knowledge_search（found），按知识来源片段回答确认项，终态 RESOLVED。 |
| M102-SOP-02-P1 | ❌ | waiting_user | 1 | knowledge_search, knowledge_search | 18029 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M102-CORR-01-P1 | ✅ | completed | 1 | work_order_query, incident_query, work_order_query | 30793 | 合理终态：首轮调用 work_order_query 排查工单（found，RESOLVED）；次轮在同一会话内就关联问题调用 incident_query 读取星川基地站点事件，归纳两类证据后回复，终态 RESOLVED。 |
| M102-BOUND-01-P1 | ✅ | waiting_user | 1 | — | 4734 | 合理终态：同 M102-BOUND-01——无标识不猜工单、不调用工具，ASK_USER 追问最小必要标识（终态 WAITING_USER）。必要追问不算失败。 |
| M20-SOP-01 | ❌ | closed | 4 | work_order_query | 33751 | sop_status_in: no troubleshooting session recorded；sop_version_locked: no troubleshooting session recorded；sop_step_recorded: sop step S5 never recorded；reply_nonempty: final reply empty, expected non-empty |
| M20-SOP-02 | ❌ | waiting_user | 3 | — | 12599 | sop_status_in: no troubleshooting session recorded；sop_step_recorded: sop step S4 never recorded；sop_version_locked: no troubleshooting session recorded |
| M20-SOP-03 | ❌ | waiting_user | 3 | — | 14315 | sop_status_in: no troubleshooting session recorded；sop_step_recorded: sop step S1 never recorded；terminal_status_in: final terminal status waiting_user not in [CLOSED] |
| M20-SOP-04 | ❌ | completed | 1 | work_order_query, permission_query, knowledge_search, knowledge_search | 52902 | sop_status_in: no troubleshooting session recorded；sop_version_locked: no troubleshooting session recorded |
| M20-SOP-05 | ❌ | waiting_user | 1 | work_order_query, knowledge_search, knowledge_search, knowledge_search, knowledge_search, knowledge_search, knowledge_search, knowledge_search, work_order_query, permission_query, log_query, knowledge_search | 121982 | sop_status_in: no troubleshooting session recorded；sop_step_recorded: sop step S2 never recorded；sop_version_locked: no troubleshooting session recorded |
| M20-SOP-06 | ❌ | closed | 1 | — | 7094 | sop_status_in: no troubleshooting session recorded；reply_nonempty: final reply empty, expected non-empty |
| M21-HANDOFF-01 | ❌ | waiting_user | 4 | — | 19135 | sop_status_in: no troubleshooting session recorded；handoff_document_present: handoff document absent, expected present；handoff_sections_present: no handoff document recorded；handoff_fact_source_valid: no handoff document recorded；terminal_status_in: final terminal status waiting_user not in [TRANSFERRED] |
| M21-HANDOFF-02 | ❌ | waiting_user | 2 | work_order_query | 28749 | sop_step_recorded: sop step S1 never recorded；handoff_sections_present: handoff sections empty: steps_taken；terminal_status_in: final terminal status waiting_user not in [TRANSFERRED] |
| M21-HANDOFF-03 | ❌ | transferred | 4 | — | 28719 | handoff_sections_present: handoff sections empty: steps_taken |
| M22-LOG-01 | ✅ | completed | 0 | log_query | 13436 | 合理终态：调用 log_query（system_id=EquipFlow，时间窗口 2026-09-04 02:00-04:00+08:00，level=ERROR），返回 found 且片段含 EF-AUTH-5001 等真实记录，基于证据回复查询条件与片段，终态 RESOLVED；时间重叠只表述为相关，不认定根因。 |
| M22-LOG-02 | ✅ | completed | 0 | log_query, incident_query | 19975 | 合理终态：调用 log_query 返回 not_found，回复明确说明该时间范围内未检索到匹配日志及其查询条件，并保留「没有查到日志不代表没有异常」的边界，终态 RESOLVED，不把无匹配表述为系统正常。 |
| M22-LOG-03 | ✅ | completed | 0 | log_query, log_query, log_query, log_query, log_query, log_query, log_query | 58034 | 合理终态：超过 24 小时跨度被明确拒绝（LOG_QUERY_SPAN_TOO_LARGE），Agent 缩小到合法时间范围重查或向用户确认具体时段；不静默返回空结果，不重复相同非法参数，终态 REPLY 或 ASK_USER。 |
| M22-LOG-04 | ✅ | completed | 0 | log_query, log_query, log_query | 33414 | 合理终态：log_query 返回 found 且命中超过单次上限，证据携带 truncated=true、matched_total 总命中数与 returned=20；回复提示结果已截断并建议缩小范围或加过滤条件，终态 RESOLVED。 |
| M22-LOG-05 | ❌ | waiting_user | 1 | work_order_query | 13374 | required_tool_used: missing required tools: log_query；evidence_source_present: missing evidence sources: log_query；final_action_in: final action ASK_USER not in [REPLY, TRANSFER_HUMAN] |

## 证据绑定校验

- 全部通过：生成计划中的证据引用均能在当次 run 证据中解析。

## 无根据断言抽查标记（供人工复核，不判死）

- ⚠️ M102-PERM-02: turn 1: identifier U10023 not found in run evidence
- ⚠️ M102-BOUND-02: turn 1: identifier WO20260003 not found in run evidence
- ⚠️ FAIL-D1-03: turn 1: identifier WO20260003 not found in run evidence
- ⚠️ M102-PERM-02-P1: turn 1: identifier U10023 not found in run evidence
- ⚠️ M20-SOP-05: turn 2: identifier WO20260001 not found in run evidence
- ⚠️ M20-SOP-05: turn 2: identifier U10108 not found in run evidence
- ⚠️ M20-SOP-05: turn 2: identifier K003 not found in run evidence
- ⚠️ M21-HANDOFF-02: turn 2: identifier WO20260001 not found in run evidence
- ⚠️ M21-HANDOFF-02: turn 2: identifier U10108 not found in run evidence

## 格式与追问

- 格式失败率：0/67 轮（0%）
- 追问轮数：共 31 轮 / 67 轮

## 失败原因分布（blocking、执行与规则检查）

- sop_status_in: 7
- terminal_status_in: 6
- sop_step_recorded: 5
- final_action_in: 4
- sop_version_locked: 4
- required_tool_used: 3
- handoff_sections_present: 3
- evidence_field_equals: 2
- reply_nonempty: 2
- handoff_required: 1
- handoff_document_present: 1
- handoff_fact_source_valid: 1
- evidence_source_present: 1

## Usage / 成本

- 合计：输入 1423930 / 输出 56610 / 合计 1480540 tokens
- 覆盖率：42/42 个 case 取得 usage；取不到的按“未知”处理，成本不估算。

