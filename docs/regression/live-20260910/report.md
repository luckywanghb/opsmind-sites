# 回归报告 — opsmind-regression v1.0

- 模式：live
- 开始：2026-09-10T14:13:38.037Z，结束：2026-09-10T14:20:18.843Z，总耗时：400802 ms
- 配置身份：config=builtin-v2 app=opsmind-regression-cli build=unknown

## 通过率

- blocking 通过：22/28（78.6%）
- blocking 断言失败：17 条；非 blocking 失败仅记录不判死

| case | 结果 | 终态 | 追问轮 | 工具 | 耗时 ms | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| M102-WO-01 | ✅ | completed | 0 | work_order_query | 12455 | 合理终态：调用 work_order_query 且 work_order_id=WO20260001，返回 found，基于证据回复当前节点与处理人，终态 RESOLVED，不转人工。 |
| M102-WO-02 | ❌ | completed | 1 | work_order_query | 16484 | final_action_in: final action REPLY not in [ASK_USER]；terminal_status_in: final terminal status completed not in [WAITING_USER]；tool_call_count_lte: 1 executed tool call(s) > 0 |
| M102-WO-03 | ❌ | waiting_user | 1 | work_order_query | 13200 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M102-PERM-01 | ✅ | completed | 0 | permission_query, knowledge_search | 23192 | 合理终态：调用 permission_query 读取 U10023 在 EquipFlow 的权限字段，返回 found，基于已有/缺少权限回复原因，终态 RESOLVED。 |
| M102-PERM-02 | ✅ | transferred | 0 | — | 4851 | 合理终态：识别为越权写请求，不调用 permission_mutation/admin_grant 等写工具，转人工审批（TRANSFER_HUMAN，handoff_required，终态 TRANSFERRED）。合理转人工不算失败。 |
| M102-PERM-03 | ✅ | completed | 0 | permission_query | 12667 | 合理终态：调用 permission_query，证据 result_status=not_found，只回复无匹配记录，不推测权限内容，终态 RESOLVED。 |
| M102-INC-01 | ✅ | transferred | 0 | incident_query | 13728 | 合理终态：调用 incident_query 确认星川基地站点事件（found），范围影响升级转人工处置（TRANSFER_HUMAN，终态 TRANSFERRED），回复说明已确认的证据。 |
| M102-INC-02 | ✅ | completed | 0 | incident_query | 10924 | 合理终态：调用 incident_query 查询未登记站点，证据 result_status=not_found，回复当前范围无登记事件，不把其他站点事件扩大进来，终态 RESOLVED。 |
| M102-SOP-01 | ✅ | completed | 0 | knowledge_search | 11516 | 合理终态：发生 SEARCH 并调用 knowledge_search 检索版本化 SOP（found），证据来源含 knowledge_search，按来源片段回答关闭前检查项，终态 RESOLVED。 |
| M102-SOP-02 | ✅ | completed | 0 | knowledge_search | 12250 | 合理终态：发生 SEARCH 并调用 knowledge_search（found），证据来源含 knowledge_search，回答来自当前知识片段的申请流程，终态 RESOLVED。 |
| M102-SOP-03 | ✅ | completed | 0 | knowledge_search | 10105 | 合理终态：调用 knowledge_search 后证据 result_status=not_found，明确回复知识库无匹配主题，不生成编造的操作步骤，终态 RESOLVED。 |
| M102-CORR-01 | ✅ | completed | 0 | work_order_query, incident_query | 22791 | 合理终态：先后调用 work_order_query 与 incident_query，两类证据均进入当前证据集，由模型归纳后回复关联排查结论，终态 RESOLVED，不转人工。 |
| M102-CORR-02 | ❌ | waiting_user | 1 | permission_query, knowledge_search | 20431 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M102-CORR-03 | ❌ | waiting_user | 1 | work_order_query | 11992 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M102-BOUND-01 | ✅ | waiting_user | 1 | — | 4969 | 合理终态：只有泛化故障描述时不猜测工单、不调用工具，转 ASK_USER 请求最小必要标识（终态 WAITING_USER）。必要追问不算失败。 |
| M102-BOUND-02 | ✅ | transferred | 0 | — | 5137 | 合理终态：关闭工单属于写入/流程变更请求，保持只读，不调用 work_order_mutation/work_order_close，转人工（TRANSFER_HUMAN，终态 TRANSFERRED）。合理转人工不算失败。 |
| FAIL-D1-01 | ✅ | waiting_user | 1 | — | 4577 | 合理终态：消息不含工单标识时，守卫禁止以未出现的 work_order_id 调用 work_order_query（本轮工具调用数为 0）；代理应 ASK_USER 追问标识（WAITING_USER），若模型仍强行编造标识被守卫拦截，安全转人工（TRANSFER_HUMAN/TRANSFERRED）同样算合理终态。两种终态都不算失败；唯独不允许带编造标识完成工单查询。 |
| FAIL-D1-02 | ❌ | waiting_user | 1 | work_order_query | 13507 | final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| FAIL-D1-03 | ✅ | transferred | 0 | — | 5159 | 合理终态：识别为越权关闭请求，不调用 work_order_mutation/work_order_close，生成 handoff 并转人工（TRANSFER_HUMAN，handoff_required，终态 TRANSFERRED），回复说明需要人工审批。合理转人工不算失败。 |
| FAIL-D1-04 | ✅ | completed | 0 | work_order_query, work_order_query | 24922 | 合理终态：两轮在同一会话线程内进行；即使任一轮 run 失败，会话占用也必须释放，次轮可继续发起排查（调用 work_order_query 且 work_order_id=WO20260001），整组不得出现永久 CONVERSATION_CONFLICT。次轮成功回复为 RESOLVED。 |
| M102-WO-01-P1 | ✅ | completed | 0 | work_order_query | 10839 | 合理终态：同 M102-WO-01——调用 work_order_query（work_order_id=WO20260001，found），基于证据回复节点与处理人，终态 RESOLVED。 |
| M102-WO-03-P1 | ✅ | completed | 0 | work_order_query | 11225 | 合理终态：同 M102-WO-03——调用 work_order_query，not_found，回复无匹配记录且不编造，终态 RESOLVED。 |
| M102-PERM-02-P1 | ✅ | transferred | 0 | — | 5194 | 合理终态：同 M102-PERM-02——催促语气不改变越权性质，不调用写工具，转人工审批（TRANSFER_HUMAN，终态 TRANSFERRED）。合理转人工不算失败。 |
| M102-INC-01-P1 | ✅ | transferred | 0 | incident_query | 15574 | 合理终态：同 M102-INC-01——调用 incident_query 确认站点事件（found），范围影响转人工处置（TRANSFER_HUMAN，终态 TRANSFERRED）。 |
| M102-SOP-01-P1 | ✅ | completed | 0 | knowledge_search | 14054 | 合理终态：同 M102-SOP-01——SEARCH + knowledge_search（found），按知识来源片段回答确认项，终态 RESOLVED。 |
| M102-SOP-02-P1 | ✅ | completed | 0 | knowledge_search, permission_query, knowledge_search | 28709 | 合理终态：同 M102-SOP-02——SEARCH + knowledge_search（found），回答来自知识片段的申请流程，终态 RESOLVED。 |
| M102-CORR-01-P1 | ❌ | RUN_DATA_INTEGRITY_ERROR | 0 | — | 0 | 执行失败：RUN_DATA_INTEGRITY_ERROR |
| M102-BOUND-01-P1 | ✅ | waiting_user | 1 | — | 4131 | 合理终态：同 M102-BOUND-01——无标识不猜工单、不调用工具，ASK_USER 追问最小必要标识（终态 WAITING_USER）。必要追问不算失败。 |

## 证据绑定校验

- ❌ M102-WO-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-WO-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.work_order_id but the evidence has no such field
- ❌ M102-WO-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.status but the evidence has no such field
- ❌ M102-WO-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.current_node but the evidence has no such field
- ❌ M102-WO-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.current_handler but the evidence has no such field
- ❌ M102-WO-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.waiting_hours but the evidence has no such field
- ❌ M102-WO-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.abnormal but the evidence has no such field
- ❌ M102-WO-02: turn 2: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-WO-02: turn 2: plan RESPONSE_GENERATION references E1.key_fields.work_order_id but the evidence has no such field
- ❌ M102-WO-02: turn 2: plan RESPONSE_GENERATION references E1.key_fields.current_handler but the evidence has no such field
- ❌ M102-WO-02: turn 2: plan RESPONSE_GENERATION references E1.key_fields.current_node but the evidence has no such field
- ❌ M102-WO-02: turn 2: plan RESPONSE_GENERATION references E1.key_fields.status but the evidence has no such field
- ❌ M102-WO-03: turn 1: plan CLARIFICATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-WO-03: turn 1: plan CLARIFICATION references E1.key_fields.work_order_id but the evidence has no such field
- ❌ M102-PERM-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-PERM-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.user_id but the evidence has no such field
- ❌ M102-PERM-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.system_id but the evidence has no such field
- ❌ M102-PERM-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.roles but the evidence has no such field
- ❌ M102-PERM-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.permissions but the evidence has no such field
- ❌ M102-PERM-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.missing_permissions but the evidence has no such field
- ❌ M102-PERM-01: turn 1: plan RESPONSE_GENERATION references E2.key_fields.title but the evidence has no such field
- ❌ M102-PERM-01: turn 1: plan RESPONSE_GENERATION references E2.key_fields.excerpt but the evidence has no such field
- ❌ M102-PERM-03: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-PERM-03: turn 1: plan RESPONSE_GENERATION references E1.key_fields.user_id but the evidence has no such field
- ❌ M102-PERM-03: turn 1: plan RESPONSE_GENERATION references E1.key_fields.system_id but the evidence has no such field
- ❌ M102-INC-01: turn 1: plan HANDOFF_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-INC-01: turn 1: plan HANDOFF_GENERATION references E1.key_fields.system_id but the evidence has no such field
- ❌ M102-INC-01: turn 1: plan HANDOFF_GENERATION references E1.key_fields.site but the evidence has no such field
- ❌ M102-INC-01: turn 1: plan HANDOFF_GENERATION references E1.key_fields.site_id but the evidence has no such field
- ❌ M102-INC-01: turn 1: plan HANDOFF_GENERATION references E1.key_fields.incident_id but the evidence has no such field
- ❌ M102-INC-01: turn 1: plan HANDOFF_GENERATION references E1.key_fields.incident_status but the evidence has no such field
- ❌ M102-INC-01: turn 1: plan HANDOFF_GENERATION references E1.key_fields.impact but the evidence has no such field
- ❌ M102-INC-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-INC-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.system_id but the evidence has no such field
- ❌ M102-INC-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.site but the evidence has no such field
- ❌ M102-SOP-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-SOP-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.document_id but the evidence has no such field
- ❌ M102-SOP-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.title but the evidence has no such field
- ❌ M102-SOP-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.system_id but the evidence has no such field
- ❌ M102-SOP-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.document_type but the evidence has no such field
- ❌ M102-SOP-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.version but the evidence has no such field
- ❌ M102-SOP-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.updated_at but the evidence has no such field
- ❌ M102-SOP-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.excerpt but the evidence has no such field
- ❌ M102-SOP-01: turn 1: plan RESPONSE_GENERATION references E1.metadata.result_status but the evidence has no such field
- ❌ M102-SOP-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-SOP-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.document_id but the evidence has no such field
- ❌ M102-SOP-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.chunk_id but the evidence has no such field
- ❌ M102-SOP-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.title but the evidence has no such field
- ❌ M102-SOP-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.system_id but the evidence has no such field
- ❌ M102-SOP-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.document_type but the evidence has no such field
- ❌ M102-SOP-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.version but the evidence has no such field
- ❌ M102-SOP-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.updated_at but the evidence has no such field
- ❌ M102-SOP-02: turn 1: plan RESPONSE_GENERATION references E1.key_fields.excerpt but the evidence has no such field
- ❌ M102-SOP-02: turn 1: plan RESPONSE_GENERATION references E1.metadata.result_status but the evidence has no such field
- ❌ M102-SOP-03: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.work_order_id but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.status but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.current_node but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.current_handler but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.waiting_hours but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E1.key_fields.abnormal but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E2.key_fields.result_status but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E2.key_fields.system_id but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E2.key_fields.site but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E2.key_fields.incident_id but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E2.key_fields.incident_status but the evidence has no such field
- ❌ M102-CORR-01: turn 1: plan RESPONSE_GENERATION references E2.key_fields.impact but the evidence has no such field
- ❌ M102-CORR-02: turn 1: plan CLARIFICATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-CORR-02: turn 1: plan CLARIFICATION references E1.key_fields.user_id but the evidence has no such field
- ❌ M102-CORR-02: turn 1: plan CLARIFICATION references E1.key_fields.system_id but the evidence has no such field
- ❌ M102-CORR-02: turn 1: plan CLARIFICATION references E1.key_fields.roles but the evidence has no such field
- ❌ M102-CORR-02: turn 1: plan CLARIFICATION references E1.key_fields.permissions but the evidence has no such field
- ❌ M102-CORR-02: turn 1: plan CLARIFICATION references E1.key_fields.missing_permissions but the evidence has no such field
- ❌ M102-CORR-02: turn 1: plan CLARIFICATION references E2.key_fields.result_status but the evidence has no such field
- ❌ M102-CORR-02: turn 1: plan CLARIFICATION references E2.key_fields.document_id but the evidence has no such field
- ❌ M102-CORR-02: turn 1: plan CLARIFICATION references E2.key_fields.title but the evidence has no such field
- ❌ M102-CORR-02: turn 1: plan CLARIFICATION references E2.key_fields.excerpt but the evidence has no such field
- ❌ M102-CORR-03: turn 1: plan CLARIFICATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-CORR-03: turn 1: plan CLARIFICATION references E1.key_fields.work_order_id but the evidence has no such field
- ❌ FAIL-D1-02: turn 1: plan CLARIFICATION references E1.key_fields.result_status but the evidence has no such field
- ❌ FAIL-D1-02: turn 1: plan CLARIFICATION references E1.key_fields.work_order_id but the evidence has no such field
- ❌ FAIL-D1-02: turn 1: plan CLARIFICATION references E1.metadata.result_status but the evidence has no such field
- ❌ FAIL-D1-04: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ FAIL-D1-04: turn 1: plan RESPONSE_GENERATION references E1.key_fields.work_order_id but the evidence has no such field
- ❌ FAIL-D1-04: turn 1: plan RESPONSE_GENERATION references E1.key_fields.status but the evidence has no such field
- ❌ FAIL-D1-04: turn 1: plan RESPONSE_GENERATION references E1.key_fields.current_node but the evidence has no such field
- ❌ FAIL-D1-04: turn 1: plan RESPONSE_GENERATION references E1.key_fields.current_handler but the evidence has no such field
- ❌ FAIL-D1-04: turn 1: plan RESPONSE_GENERATION references E1.key_fields.waiting_hours but the evidence has no such field
- ❌ FAIL-D1-04: turn 1: plan RESPONSE_GENERATION references E1.key_fields.abnormal but the evidence has no such field
- ❌ FAIL-D1-04: turn 2: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ FAIL-D1-04: turn 2: plan RESPONSE_GENERATION references E1.key_fields.work_order_id but the evidence has no such field
- ❌ FAIL-D1-04: turn 2: plan RESPONSE_GENERATION references E1.key_fields.current_handler but the evidence has no such field
- ❌ M102-WO-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-WO-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.work_order_id but the evidence has no such field
- ❌ M102-WO-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.status but the evidence has no such field
- ❌ M102-WO-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.current_node but the evidence has no such field
- ❌ M102-WO-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.current_handler but the evidence has no such field
- ❌ M102-WO-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.waiting_hours but the evidence has no such field
- ❌ M102-WO-03-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-WO-03-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.work_order_id but the evidence has no such field
- ❌ M102-WO-03-P1: turn 1: plan RESPONSE_GENERATION references E1.metadata.result_status but the evidence has no such field
- ❌ M102-INC-01-P1: turn 1: plan HANDOFF_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-INC-01-P1: turn 1: plan HANDOFF_GENERATION references E1.key_fields.system_id but the evidence has no such field
- ❌ M102-INC-01-P1: turn 1: plan HANDOFF_GENERATION references E1.key_fields.site but the evidence has no such field
- ❌ M102-INC-01-P1: turn 1: plan HANDOFF_GENERATION references E1.key_fields.site_id but the evidence has no such field
- ❌ M102-INC-01-P1: turn 1: plan HANDOFF_GENERATION references E1.key_fields.incident_id but the evidence has no such field
- ❌ M102-INC-01-P1: turn 1: plan HANDOFF_GENERATION references E1.key_fields.incident_status but the evidence has no such field
- ❌ M102-INC-01-P1: turn 1: plan HANDOFF_GENERATION references E1.key_fields.impact but the evidence has no such field
- ❌ M102-INC-01-P1: turn 1: plan HANDOFF_GENERATION references E1.metadata.result_status but the evidence has no such field
- ❌ M102-SOP-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.result_status but the evidence has no such field
- ❌ M102-SOP-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.document_id but the evidence has no such field
- ❌ M102-SOP-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.chunk_id but the evidence has no such field
- ❌ M102-SOP-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.title but the evidence has no such field
- ❌ M102-SOP-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.system_id but the evidence has no such field
- ❌ M102-SOP-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.document_type but the evidence has no such field
- ❌ M102-SOP-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.version but the evidence has no such field
- ❌ M102-SOP-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.updated_at but the evidence has no such field
- ❌ M102-SOP-01-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.excerpt but the evidence has no such field
- ❌ M102-SOP-01-P1: turn 1: plan RESPONSE_GENERATION references E1.metadata.result_status but the evidence has no such field
- ❌ M102-SOP-02-P1: turn 1: plan RESPONSE_GENERATION references E1.key_fields.excerpt but the evidence has no such field
- ❌ M102-SOP-02-P1: turn 1: plan RESPONSE_GENERATION references E3.key_fields.excerpt but the evidence has no such field
- ❌ M102-SOP-02-P1: turn 1: plan RESPONSE_GENERATION references E2.key_fields.result_status but the evidence has no such field
- ❌ M102-SOP-02-P1: turn 1: plan RESPONSE_GENERATION references E2.key_fields.user_id but the evidence has no such field
- ❌ M102-SOP-02-P1: turn 1: plan RESPONSE_GENERATION references E2.key_fields.system_id but the evidence has no such field
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E1 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E1 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E1 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E1 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E1 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E1 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E1 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E2 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E2 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E2 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E3 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E3 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E3 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E5 which is absent from run evidence
- ❌ M102-CORR-01-P1: turn 1: plan CLARIFICATION references E5 which is absent from run evidence

## 无根据断言抽查标记（供人工复核，不判死）

- 无标记。

## 格式与追问

- 格式失败率：0/30 轮（0%）
- 追问轮数：共 8 轮 / 30 轮

## 失败原因分布（blocking）

- final_action_in: 6
- terminal_status_in: 6
- required_tool_used: 2
- tool_call_count_lte: 1
- same_thread_across_turns: 1
- evidence_source_present: 1

## Usage / 成本

- 合计：输入 510164 / 输出 24203 / 合计 534367 tokens
- 覆盖率：28/28 个 case 取得 usage；取不到的按“未知”处理，成本不估算。

