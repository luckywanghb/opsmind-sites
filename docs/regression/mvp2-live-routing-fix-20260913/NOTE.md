# 目录说明（诚实性标注）

本目录用于 MVP2.0-2.2 路由修复（P1-1）后的 live 回归证据。

- 根目录下的 `report.md` / `result.jsonl` 是**最后一次执行**的产物，但该次执行
  期间 DeepSeek 账户余额耗尽（API 返回 402 Insufficient Balance，
  `MODEL_INVOCATION_FAILED`，7.5 秒内 14 例全"失败"），**不能作为通过率证据**。
- 有效的修复后 live 证据是修复任务卡 `docs/TASK-MVP2-05-FIX.md` 中记录的
  三轮完整执行（13/14、12/14、10/14，均在该次 402 之前真实完成），以及
  `m20-sop-05-rerun-passed/` 中保存的单例复跑产物（观察记录语义修复后
  M20-SOP-05 live 通过）。
- 三轮有效执行的逐例结果在 TASK-MVP2-05-FIX.md 中有完整表格；本目录根下的
  402 产物保留原样以便审计 API 错误形态。
