# 对比报告 — opsmind-regression vselftest-0.1（selftest）

- A：开始 2026-09-10T09:03:01.305Z，运行耗时 1870 ms
- B：开始 2026-09-10T13:41:10.805Z，运行耗时 1580 ms
- 对齐 case 数：3（仅 A：0，仅 B：0）

## 结论概览

- 终态通过率：A 3/3（100%） → B 3/3（100%）
- 改善 0 / 退化 0 / 持续通过 3 / 持续失败 0

## 退化

- 无退化。

## 改善

- 无改善。

## 持平

- 持续通过（3）：ST-01、ST-02、ST-03
- 持续失败（0）：无

## 逐断言翻转明细（含非 blocking）

- 两侧均无断言失败记录，无可列翻转。

## 汇总指标前后对比

| 指标 | A | B |
| --- | --- | --- |
| 终态通过率 | 3/3（100%） | 3/3（100%） |
| 证据校验失败计数 | 0 | 0 |
| 格式失败计数 | 0 | 0 |
| 平均追问轮数 | 0.3（共 1） | 0.3（共 1） |
| 平均耗时 ms | 139 | 91 |
| 总耗时 ms | 417 | 273 |
| usage 合计 | 未知（0/3 个 case 取得 usage） | 未知（0/3 个 case 取得 usage） |

## 配置身份

- A：app_version=opsmind-regression-cli，build_sha=unknown，cheap_profile=deepseek，strong_profile=deepseek，fallback_profile=deepseek，configuration_snapshot_id=builtin-v2，configuration_version_id=builtin-v2，configuration_draft_revision=未知，preview=false
- B：app_version=opsmind-regression-cli，build_sha=unknown，cheap_profile=deepseek-v4-pro，strong_profile=deepseek-v4-pro，fallback_profile=deepseek-v4-pro，configuration_snapshot_id=mvp12b-smoke-snap-1，configuration_version_id=mvp12b-smoke-v1，configuration_draft_revision=未知，preview=false

---

小样本结果仅代表该测试集，不宣称总体准确率。

