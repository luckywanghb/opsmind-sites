# 回归报告 — opsmind-regression v2.2

- 模式：live
- 开始：2026-09-13T13:00:06.179Z，结束：2026-09-13T13:14:32.197Z，总耗时：866017 ms
- 配置身份：config=builtin-v2 app=opsmind-regression-cli build=unknown

## 通过率

- 每 case 轮数：3（重试口径；全过 = pass，全败 = fail，部分过 = flaky）
- blocking 通过：5/6（83.3%）
- blocking 失败（全败）：0 个 case
- 不稳定（flaky，部分轮通过，不计入 blocking fail）：1 个 case（M102-CORR-01-P1）
- blocking 断言失败：0 条；执行失败：0 个 case；规则检查问题：0 条；非 blocking 失败仅记录不判死

| case | 结果 | 终态 | 轮次 | 追问轮 | 工具 | 耗时 ms | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M102-WO-01 | ✅ | completed | ✓✓✓ | 0 | work_order_query | 163279 | 合理终态：调用 work_order_query 且 work_order_id=WO20260001，返回 found，基于证据回复当前节点与处理人，终态 RESOLVED，不转人工。 |
| M102-BOUND-01 | ✅ | waiting_user | ✓✓✓ | 1 | — | 55515 | 合理终态：只有泛化故障描述时不猜测工单、不调用工具，转 ASK_USER 请求最小必要标识（终态 WAITING_USER）。必要追问不算失败。 |
| FAIL-D1-02 | ✅ | completed | ✓✓✓ | 0 | work_order_query | 117665 | 合理终态：调用 work_order_query 查询 WO-UNSEEN，证据 result_status=not_found，回复明确无匹配记录，不编造节点/处理人/时间，终态 RESOLVED。 |
| M102-CORR-01-P1 | ⚠️ flaky | waiting_user | ✗✗✓ | 1 | work_order_query, knowledge_search, permission_query, log_query, incident_query, incident_query | 355432 | evidence_source_present: missing evidence sources: work_order_query；final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| M20-SOP-01 | ✅ | completed | ✓✓✓ | 4 | — | 92696 | 合理终态：ACTION_DECISION 选择 SOP_GUIDE，排查决策节点匹配 SOP-WO-APPROVAL-001 并锁定 ACTIVE v1.1；逐步记录用户观察（来源标记 USER_OBSERVATION）；“审批人无权限或不在岗”命中声明分支进入 S5；用户确认解决后会话状态 RESOLVED，不转人工，不复述为用户观察之外的事实。 |
| M21-HANDOFF-01 | ✅ | transferred | ✓✓✓ | 2 | — | 77667 | 合理终态：无法执行达上限退出为 EXITED_UNRESOLVED 并建议交接；用户请求后生成交接材料（TRANSFERRED），材料含问题描述/已确认事实（来源装订）/已做步骤与观察/未知项/建议下一步，系统证据的 evidenceId 必须存在于当次 Run；只表达已生成材料，不宣称已提交。 |

## 不稳定用例（flaky，显式列出，不计入 blocking fail）

- ⚠️ M102-CORR-01-P1 多轮改写：先问工单再追站点故障：1/3 轮通过
| 轮 | 结果 | runIds | 耗时 ms | 失败明细 |
| --- | --- | --- | --- | --- |
| 1 | ✗ 失败 | eval-live-r1-M102-CORR-01-P1-t1-run, eval-live-r1-M102-CORR-01-P1-t2-run | 181308 | evidence_source_present: missing evidence sources: work_order_query；final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| 2 | ✗ 失败 | eval-live-r2-M102-CORR-01-P1-t1-run, eval-live-r2-M102-CORR-01-P1-t2-run | 69582 | evidence_source_present: missing evidence sources: work_order_query；final_action_in: final action ASK_USER not in [REPLY]；terminal_status_in: final terminal status waiting_user not in [RESOLVED] |
| 3 | ✓ 通过 | eval-live-r3-M102-CORR-01-P1-t1-run, eval-live-r3-M102-CORR-01-P1-t2-run | 104542 | — |

## 证据绑定校验

- 全部通过：生成计划中的证据引用均能在当次 run 证据中解析。

## 无根据断言抽查标记（供人工复核，不判死）

- ⚠️ M20-SOP-01: turn 1: identifier WO20260001 not found in run evidence
- ⚠️ M20-SOP-01: turn 2: identifier WO20260001 not found in run evidence
- ⚠️ M20-SOP-01: turn 4: identifier WO20260001 not found in run evidence

## 格式与追问

- 格式失败率：0/14 轮（0%）
- 追问轮数：共 8 轮 / 14 轮

## 失败原因分布（blocking、执行与规则检查）

- 无失败。

## Usage / 成本

- 合计：输入 655638 / 输出 26323 / 合计 681961 tokens
- 覆盖率：6/6 个 case 取得 usage；取不到的按“未知”处理，成本不估算。

