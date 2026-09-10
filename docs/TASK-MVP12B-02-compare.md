# TASK-MVP12B-02 — 对比引擎 + 报告 + CLI

Status: 待派发。

## 目标

同一回归集、同一模式、两次运行的结果做逐样本对比，产出可复现的改善/退化/持平报告 —— 1.2b 的核心证据产物。

## 共享契约（总卡 TASK-MVP12B-000 已冻结）

- 输入解耦：只读两个运行目录（各含 `result.jsonl`），不重跑；`suiteId`+`suiteVersion`+`mode` 任一不同则拒绝并说明（防错配对比）。
- case 级翻转（按 `case_id` 对齐，blocking 断言口径）：
  - 改善 = A 存在 blocking 失败 → B 全过；退化 = A 全过 → B 存在 blocking 失败；持续通过 / 持续失败（持平两类分列）。
  - 逐断言翻转明细另列（含非 blocking）。
- 汇总：四类计数、终态通过率前后、证据校验失败计数前后、格式失败计数前后、平均追问轮数前后、平均/总耗时前后、usage 前后合计（缺失标"未知"）、双方 configIdentity。
- 报告必须有"退化"小节（为空也明示"无退化"）+ "小样本结果仅代表该测试集，不宣称总体准确率"声明。

## 范围

1. `lib/eval/compare.ts`：结果加载（jsonl 解析 + 形状校验）、套件/模式一致性校验、逐 case 对齐与翻转求值、汇总计算、CompareReport 渲染（JSON + Markdown）。
2. `scripts/regression/compare.ts` CLI：`node --import tsx scripts/regression/compare.ts --a <dirA> --b <dirB> --out <dir>` → `compare.json` + `compare.md`；退出码 0 = 对比完成（退化是数据不是进程失败）；2 = 参数/输入错误。
3. `tests/regression/compare.test.ts`：构造两个结果集覆盖 改善/退化/持续通过/持续失败/suite 不匹配拒绝/mode 不匹配拒绝/usage 缺失标未知/空退化小节明示。
4. `docs/mvp12b-02-compare-development.md`：口径定义、示例报告片段、已知局限。

## 边界

只新增：`lib/eval/compare.ts`、`scripts/regression/compare.ts`、`tests/regression/compare.test.ts`、`docs/mvp12b-02-compare-development.md`。**不改** `lib/eval/runner.ts`、`report.ts`、`assertions.ts`、`checks.ts`（M12B-01 并行开发中）；只读 import 1.2a 已合并的类型。确需越界先停下写进报告。

## 验收

- `tests/regression` 全绿；全量测试不劣化（基线 196 / 194 通过 / 0 失败 / 2 跳过，需提权）。
- `tsc --noEmit` 0 错误；`npm run lint` 无新增告警；`npm run build` 通过。
- 用 1.2a selftest 样例产物（`docs/regression/selftest-sample/`）与自身做一次 compare 冒烟（同结果对比 = 全部持平），产物落 `docs/regression/` 并在报告中说明。
