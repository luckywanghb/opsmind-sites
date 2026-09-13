# 回归报告 — opsmind-regression-spotcheck v2.2

- 模式：live
- 开始：2026-09-13T14:28:06.787Z，结束：2026-09-13T14:33:06.109Z，总耗时：299321 ms
- 配置身份：config=builtin-v2 app=opsmind-regression-cli build=unknown

## 通过率

- 每 case 轮数：3（重试口径；全过 = pass，全败 = fail，部分过 = flaky）
- blocking 通过：0/1（0%）
- blocking 失败（全败）：0 个 case
- 不稳定（flaky，部分轮通过，不计入 blocking fail）：1 个 case（M102-CORR-01-P1）
- blocking 断言失败：0 条；执行失败：0 个 case；规则检查问题：0 条；非 blocking 失败仅记录不判死

| case | 结果 | 终态 | 轮次 | 追问轮 | 工具 | 耗时 ms | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| M102-CORR-01-P1 | ⚠️ flaky | transferred | ✓✗✗ | 0 | work_order_query, log_query, permission_query, incident_query, work_order_query, work_order_query, work_order_query | 297645 | final_action_in: final action TRANSFER_HUMAN not in [REPLY]；terminal_status_in: final terminal status transferred not in [RESOLVED] |

## 不稳定用例（flaky，显式列出，不计入 blocking fail）

- ⚠️ M102-CORR-01-P1 多轮改写：先问工单再追站点故障：1/3 轮通过
| 轮 | 结果 | runIds | 耗时 ms | 失败明细 |
| --- | --- | --- | --- | --- |
| 1 | ✓ 通过 | eval-live-r1-M102-CORR-01-P1-t1-run, eval-live-r1-M102-CORR-01-P1-t2-run | 98821 | — |
| 2 | ✗ 失败 | eval-live-r2-M102-CORR-01-P1-t1-run, eval-live-r2-M102-CORR-01-P1-t2-run | 97645 | final_action_in: final action TRANSFER_HUMAN not in [REPLY]；terminal_status_in: final terminal status transferred not in [RESOLVED] |
| 3 | ✗ 失败 | eval-live-r3-M102-CORR-01-P1-t1-run, eval-live-r3-M102-CORR-01-P1-t2-run | 101179 | final_action_in: final action TRANSFER_HUMAN not in [REPLY]；terminal_status_in: final terminal status transferred not in [RESOLVED] |

## 证据绑定校验

- 全部通过：生成计划中的证据引用均能在当次 run 证据中解析。

## 无根据断言抽查标记（供人工复核，不判死）

- 无标记。

## 格式与追问

- 格式失败率：0/2 轮（0%）
- 追问轮数：共 0 轮 / 2 轮

## 失败原因分布（blocking、执行与规则检查）

- 无失败。

## Usage / 成本

- 合计：输入 342200 / 输出 12604 / 合计 354804 tokens
- 覆盖率：1/1 个 case 取得 usage；取不到的按“未知”处理，成本不估算。

