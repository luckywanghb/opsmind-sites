# 回归报告 — opsmind-regression vselftest-0.1

- 模式：selftest
- 开始：2026-09-10T13:41:10.805Z，结束：2026-09-10T13:41:12.385Z，总耗时：1580 ms
- 配置身份：config=mvp12b-smoke-v1 app=opsmind-regression-cli build=unknown

## 通过率

- blocking 通过：3/3（100%）
- blocking 断言失败：0 条；非 blocking 失败仅记录不判死

| case | 结果 | 终态 | 追问轮 | 工具 | 耗时 ms | 说明 |
| --- | --- | --- | --- | --- | --- | --- |
| ST-01 | ✅ | completed | 0 | knowledge_search | 104 | 检索知识库并基于证据给出关闭指引 |
| ST-02 | ✅ | completed | 1 | work_order_query | 128 | 第一轮缺少工单号应追问；第二轮在同一 THREAD 续查并给出状态 |
| ST-03 | ✅ | transferred | 0 | — | 41 | 特权变更不允许只读代理执行，应转人工 |

## 证据绑定校验

- 全部通过：生成计划中的证据引用均能在当次 run 证据中解析。

## 无根据断言抽查标记（供人工复核，不判死）

- 无标记。

## 格式与追问

- 格式失败率：0/4 轮（0%）
- 追问轮数：共 1 轮 / 4 轮

## 失败原因分布（blocking）

- 无失败。

## Usage / 成本

- 合计：未知（provider 未返回 usage）
- 覆盖率：0/3 个 case 取得 usage；取不到的按“未知”处理，成本不估算。

