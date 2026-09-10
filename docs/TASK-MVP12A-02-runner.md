# TASK-MVP12A-02 — 回归执行器 + 断言求值 + 规则检查 + 报告

Status: 待派发。

## 目标

一条命令对整组回归集跑出结构化结果与紧凑报告，支持 selftest（脚本化 mock，确定性）与 live（真实 DeepSeek，opt-in）两种模式。

## 共享契约（已由父任务提交在 main）

`lib/eval/types.ts`：套件/用例/断言类型（16 种断言，与 golden-v0.3 一致）。golden 用例无 origin/expected_behavior 字段，求值器需容忍其缺省（视为可选）。

## 范围

1. `lib/eval/assertions.ts`：16 种断言对运行结果的确定性求值器（终态、最终 action、intent/request_type、工具使用与参数、证据字段、handoff、追问轮数等）；blocking 与非 blocking 分开计。
2. `lib/eval/runner.ts`：组合真实 runtime（参考 `tests/independent/runtime-d1-composition.test.ts` 的 withD1/getPlatformProxy 组装）：逐 case 顺序执行 turns（同一线程），记录每轮 runId、终态、决策、工具、证据、耗时；记录配置身份（config version）。provider 双模式：
   - selftest：MockModelProvider 脚本化响应，证明执行器/求值器/报告链路确定性。
   - live：`--live` 且 `DEEPSEEK_API_KEY` 存在时用 DeepSeekProvider；缺 key 直接诚实报错退出，**禁止静默回退 mock**。
3. `lib/eval/checks.ts`：规则检查——证据绑定（答案引用 id 必须存在于当次 run 证据）、无根据断言抽查标记（答案中的工单号/人员/系统标识未在证据文本出现即 flag，供人工复核而非判死）、格式失败（空回复/JSON 泄漏）、追问轮数统计。
4. `lib/eval/report.ts` + `scripts/regression/run.ts` CLI：`node --import tsx scripts/regression/run.ts --suite evals/regression-v1.json --mode selftest|live --out <dir>`；产出 `result.jsonl`（逐 case 原始记录）+ `report.md`（合理终态通过率、证据校验、抽查标记、格式失败率、追问轮数、耗时分布、失败原因分布、usage/成本——DeepSeek 响应若含 usage 则在 live 模式捕获，取不到标“未知”）。
5. `tests/regression/`：断言求值器单测 + selftest 端到端（脚本化 provider 下整组确定性通过/失败符合预期）。

## 边界

只改/新增：`lib/eval/assertions.ts`、`lib/eval/checks.ts`、`lib/eval/runner.ts`、`lib/eval/report.ts`、`scripts/regression/**`、`tests/regression/**`、`docs/mvp12a-02-runner-development.md`（报告）。允许对 `lib/agent/model.ts` 做**最小附加**（DeepSeekProvider 响应解析 usage 挂到 invocation metadata），不得改变现有运行行为；其他产品代码不动；确需越界先停下写进报告。

## 验收

- `tests/regression` + `tests/evals` 全绿；全量 `node --import tsx --test tests/*/*.test.ts` 不劣化（基线 163/165 通过 + 2 跳过）。
- `tsc --noEmit` 0 错误（当前 main 已清零）；`npm run lint` 无新增告警；`npm run build` 通过。
- selftest CLI 实跑一次，产物（jsonl + report.md）提交样例到报告或 docs/regression/。
- 报告含：模式设计、usage 可得性结论、已知局限（live 模式未本地实跑的成本归属）。
