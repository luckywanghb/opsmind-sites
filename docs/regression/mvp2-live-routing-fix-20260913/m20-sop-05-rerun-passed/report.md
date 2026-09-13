# 回归报告 — opsmind-regression-m20-sop-05-rerun v2.2

- 模式：live
- 开始：2026-09-13T08:26:47.130Z，结束：2026-09-13T08:27:04.877Z，总耗时：17746 ms
- 配置身份：config=builtin-v2 app=opsmind-regression-cli build=unknown

## 通过率

- blocking 通过：1/1（100%）
- blocking 断言失败：0 条；执行失败：0 个 case；规则检查问题：0 条；非 blocking 失败仅记录不判死

| case | 结果 | 终态 | 追问轮 | 工具 | 耗时 ms | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| M20-SOP-05 | ✅ | waiting_user | 3 | — | 16522 | 合理终态：暂停时会话 PAUSED 且记录保留；继续后回到已确认的 S2（不重复推进、不重复呈现），会话回到 AWAITING_OBSERVATION。 |

## 证据绑定校验

- 全部通过：生成计划中的证据引用均能在当次 run 证据中解析。

## 无根据断言抽查标记（供人工复核，不判死）

- ⚠️ M20-SOP-05: turn 1: identifier WO20260001 not found in run evidence
- ⚠️ M20-SOP-05: turn 3: identifier WO20260001 not found in run evidence
- ⚠️ M20-SOP-05: turn 4: identifier WO20260001 not found in run evidence

## 格式与追问

- 格式失败率：0/4 轮（0%）
- 追问轮数：共 3 轮 / 4 轮

## 失败原因分布（blocking、执行与规则检查）

- 无失败。

## Usage / 成本

- 合计：输入 18562 / 输出 860 / 合计 19422 tokens
- 覆盖率：1/1 个 case 取得 usage；取不到的按“未知”处理，成本不估算。

