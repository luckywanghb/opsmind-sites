# 回归报告 — opsmind-regression-routing-fix v2.2

- 模式：live
- 开始：2026-09-13T08:43:22.144Z，结束：2026-09-13T08:43:29.777Z，总耗时：7632 ms
- 配置身份：config=builtin-v2 app=opsmind-regression-cli build=unknown

## 通过率

- blocking 通过：0/14（0%）
- blocking 断言失败：54 条；执行失败：14 个 case；规则检查问题：0 条；非 blocking 失败仅记录不判死

| case | 结果 | 终态 | 追问轮 | 工具 | 耗时 ms | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| M20-SOP-01 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 463 | 执行失败：MODEL_INVOCATION_FAILED |
| M20-SOP-02 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 456 | 执行失败：MODEL_INVOCATION_FAILED |
| M20-SOP-03 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 447 | 执行失败：MODEL_INVOCATION_FAILED |
| M20-SOP-04 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 421 | 执行失败：MODEL_INVOCATION_FAILED |
| M20-SOP-05 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 427 | 执行失败：MODEL_INVOCATION_FAILED |
| M20-SOP-06 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 405 | 执行失败：MODEL_INVOCATION_FAILED |
| M21-HANDOFF-01 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 441 | 执行失败：MODEL_INVOCATION_FAILED |
| M21-HANDOFF-02 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 417 | 执行失败：MODEL_INVOCATION_FAILED |
| M21-HANDOFF-03 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 440 | 执行失败：MODEL_INVOCATION_FAILED |
| M22-LOG-01 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 425 | 执行失败：MODEL_INVOCATION_FAILED |
| M22-LOG-02 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 432 | 执行失败：MODEL_INVOCATION_FAILED |
| M22-LOG-03 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 408 | 执行失败：MODEL_INVOCATION_FAILED |
| M22-LOG-04 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 420 | 执行失败：MODEL_INVOCATION_FAILED |
| M22-LOG-05 | ❌ | MODEL_INVOCATION_FAILED | 0 | — | 418 | 执行失败：MODEL_INVOCATION_FAILED |

## 证据绑定校验

- 全部通过：生成计划中的证据引用均能在当次 run 证据中解析。

## 无根据断言抽查标记（供人工复核，不判死）

- 无标记。

## 格式与追问

- 格式失败率：0/14 轮（0%）
- 追问轮数：共 0 轮 / 14 轮

## 失败原因分布（blocking、执行与规则检查）

- execution_error (MODEL_INVOCATION_FAILED): 14
- reply_nonempty: 9
- sop_status_in: 7
- terminal_status_in: 6
- sop_step_recorded: 5
- required_tool_used: 5
- final_action_in: 5
- sop_version_locked: 4
- evidence_field_equals: 4
- handoff_document_present: 3
- handoff_sections_present: 3
- handoff_fact_source_valid: 2
- evidence_source_present: 1

## Usage / 成本

- 合计：未知（provider 未返回完整 usage）
- 覆盖率：0/14 个 case 取得 usage；取不到的按“未知”处理，成本不估算。

