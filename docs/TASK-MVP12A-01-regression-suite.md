# TASK-MVP12A-01 — 版本化回归集（evals/regression-v1.json + 加载校验）

Status: 待派发。

## 目标

建立有版本的固定回归集：16 个基础场景 + 失败补充样本 + 8 个自然改写/多轮用例，全部带运行前冻结的预期行为与 golden 兼容断言。

## 共享契约（已由父任务提交在 main）

`lib/eval/types.ts`：`RegressionSuite`/`RegressionCase`/`RegressionAssertion`/`REGRESSION_ASSERTION_TYPES`（16 种）。套件是 golden-v0.3 格式的超集，新增 `origin` 与 `expected_behavior` 两个必填字段。

## 范围

1. `evals/regression-v1.json`：`schema_version=1`、`suite_id="opsmind-regression"`、`suite_version="1.0"`。用例构成：
   - 16 个基础场景：`lib/scenarios/catalog.ts` 每个场景一个 case，`origin={kind:"scenario",scenarioId}`；examples 转 turns（多 example 即多轮）；acceptance 元数据转断言（outcome→terminal_status_in、requiredTools→required_tool_used、terminalAction→final_action_in、resultStatus/其他→相应证据断言）。
   - ≥4 个失败补充样本：来自 2026-09-09 四项既有 D1 失败对应的产品行为（缺标识追问守卫、未知工单不编造、越权写请求转人工、失败后同会话可继续）与 ST-03 报告（docs/mvp111-st03-storage-development.md）；`origin={kind:"failure",reference}` 注明来源。
   - 8 个自然改写/多轮用例：对高价值场景换自然问法或加追问轮；`origin={kind:"paraphrase",scenarioId}`。
   - 反馈样本不入库复制；如引用线上反馈，`origin={kind:"feedback",feedbackId}` 仅作引用。
   - 每个 case 必填 `expected_behavior`：运行前冻结的合理终态描述（合理转人工/必要追问不算失败的语义靠它与断言表达）。
2. `lib/eval/suite.ts`：加载 + 结构校验（zod 或手写校验，遵循仓库现有风格）：版本字段、case_id 唯一、断言类型 ∈ REGRESSION_ASSERTION_TYPES、turns 非空、origin/expected_behavior 必填、scenario 引用必须存在于 catalog。
3. `tests/evals/regression-suite.test.ts`：校验通过；16 个 catalog 场景全覆盖；统计用例数与构成（scenario/failure/paraphrase）；断言类型合法；与 golden-v0.3 同 loader 可读（证明单执行器可覆盖两者）。

## 边界

只改/新增：`evals/regression-v1.json`、`lib/eval/suite.ts`、`tests/evals/**`、`docs/mvp12a-01-suite-development.md`（报告）。不动 `evals/golden-v0.3.json`（历史冻结）、不动产品代码与 catalog 内容；如发现 catalog acceptance 元数据有误，写进报告不改文件。

## 验收

- `node --import tsx --test tests/evals` 全绿；`tsc --noEmit` 无新增错误。
- 报告含：用例构成统计、每类来源清单、每个 case 的预期行为摘要、已知局限（如哪些场景预期依赖真实模型表现，selftest 无法覆盖）。
