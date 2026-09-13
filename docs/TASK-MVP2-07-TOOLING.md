# TASK-MVP2-07 — 工具链遗留事项（重试口径 + vitest 依赖根治）

日期：2026-09-13。执行人：开发子代理（任务卡 MVP2-07）。
范围：只改评测/测试工具链（lib/eval、scripts/regression、tests、package.json、
package-lock.json、本文档）。未触碰任何产品运行时代码（lib/agent、lib/sop、
lib/server runtime、components、app、db/drizzle 均无变更，见 `git diff main`）。
基线：main @ 251b06e（294 单测全绿）。

## 任务一：回归体系引入重试口径

### 背景
live 模型决策存在非确定性漂移（验收记录 R1：M22-LOG-03 稳定性 1/3，
失败集合逐轮不同）。单轮 live 失败无法区分"产品回归"与"决策漂移"。

### 实现
- `lib/eval/rounds.ts`（新）：聚合纯函数 `aggregateCaseRounds` +
  `normalizeRounds`。口径：**全过 = pass、全败 = fail、部分过 = flaky**
  （不稳定：显式列出、不计入 blocking fail、绝不静默吞掉）。聚合保留
  逐轮原始记录（`CaseRoundRecord`：每轮 evaluation/checks/turns/plans/
  usage/runIds/threadIds），代表轮取首个失败轮（失败明细可见），
  usage/耗时/调用数跨轮求和（usage 任一轮未知则合计未知，不把未知估零）。
- `lib/eval/runner.ts`：`RunnerOptions.rounds` + 套件级 `default_rounds`
  （parseRegressionSuite 校验，1–20 整数）；每 case 独立执行 n 轮，
  轮次后缀进 idPrefix（`...-r1/-r2/-r3`），每轮 runId/threadId 独立可追溯；
  `SuiteRunResult.rounds`；**默认单轮（rounds=1）行为与 1.2a 完全一致**
  （聚合为恒等映射，flaky 不可能出现）。
- `lib/eval/report.ts`：jsonl 聚合行新增 `outcome`（pass/fail/flaky）、
  `flaky`、`rounds`、`rounds_detail`（逐轮判定+断言级失败+runIds）；
  rounds > 1 时每轮另写一条完整 `case_round` 原始记录（含该轮全部 turn
  明细）；单轮（默认口径）不额外输出，result.jsonl 行数保持 1.2a 形状
  （case 数 + 1）。
  markdown 报告三档呈现：blocking 通过 / blocking 失败（全败）/ 不稳定
  （flaky）计数 + case 表"轮次"列（✓✗图样）+ 「不稳定用例」专节
  （逐轮表格：结果/runIds/耗时/失败明细）。flaky case 不计入失败原因分布
  （避免重复计入）。
- `lib/eval/compare.ts`：加载侧兼容——新工件读 `outcome/flaky/rounds`，
  旧工件（无这些字段）回退 1.2a 单轮口径（outcome = passed?pass:fail）；
  `case_round` 记录形状校验后跳过、不参与对齐。判定矩阵：
  pass→flaky = destabilized（提示，非退化）、flaky→pass = stabilized、
  flaky→flaky = still_flaky、**flaky→fail = regressed（不稳定固化为持续
  失败）**、退化仍要求 B 全败。报告新增「不稳定（flaky，非阻塞提示）」节。
- `scripts/regression/run.ts`：新增 `--rounds <n>`（CLI 覆盖套件默认值），
  终态日志输出 `passed/failed/flaky` 三档。
- `lib/eval/types.ts`：`RegressionSuite.default_rounds?` 契约说明。

### 单元测试（tests/regression/rounds.test.ts，11 例新增）
全过/全败/部分过/单轮恒等/空轮报错/usage 未知规则/rounds_detail 与
case_round 可追溯/报告三档专节/旧工件兼容/case_round 容忍/判定矩阵
（漂移 pass→flaky 不判退化）。既有 report/compare 测试 fixture 适配新字段。

### 验证（本机实际执行）
- `npx vitest run tests/regression/ …`：52 例全绿（含新增 11 例）。
- 端到端冒烟：`node --import tsx scripts/regression/run.ts --suite
  scripts/regression/fixtures/selftest-suite.json --mode selftest --script
  scripts/regression/fixtures/selftest-script.json --rounds 2
  --out /tmp/mvp207-smoke` → `mode=selftest cases=3 rounds=2 passed=3
  failed=0 flaky=0`；result.jsonl 含 6 条 case_round 原始记录，
  report.md 三档段落齐全。

## 任务二：vitest 依赖彻底修复（消除 /tmp/opsmind-vitest）

### 结论（arborist 调查）
当时"npm arborist semver bug"的判断**不准确**。真正地雷是
`package-lock.json` 里一条损坏条目：
`node_modules/@img/sharp-wasm32/node_modules/@emnapi/runtime` 只有
`{dev, optional}` 而**没有 version/resolved/integrity**。arborist 把它加载成
空版本节点，随后放置 `@emnapi/runtime@1.11.3`（sharp-wasm32 的依赖，经
miniflare→sharp 引入）时在 `Node.canDedupe → semver.gte('', '1.11.3')`
崩溃，报 `npm error Invalid Version:`（日志：
`idealTree:node_modules/@img/sharp-wasm32` 计时器处截断）。

最小复现（npm 10.9.8 / node v22.22.3）：
1. `package.json` 仅含 `vitest 3.2.7 + miniflare 4.20260515.0` → 安装成功；
2. 同上前缀 + 从本仓库复制的 `package-lock.json` → `npm install` 崩溃；
3. 删除上述损坏 lock 条目后重试 → 成功。
即：该损坏条目在 main 的 lock 中已存在（与本次是否新增 vitest 无关，
任何触发 @emnapi/runtime 重新放置的依赖变更都会踩中），属于 npm 旧版本
写出的不完整 optional-dep lock 条目（对应 npm/cli 修复方向
PR #9343 "skip lockfile entries for optional deps with incomplete manifests"，
npm 10.9.9+/11 已修；本机 hermes node 自带 npm 10.9.8 仍会读崩）。

同类已知问题：vitejs/vite#23121（Vite 8 optional devtools peer graph +
vitest 时 arborist 崩溃，另一症状 `edgesOut` null），佐证 vitest 可选 peer
面会暴露 npm 10.9.x arborist 的若干缺陷；本仓库实际触发点经逐条二分确认为
上述损坏 lock 条目。

### 修复
- `package.json`：devDependencies 正式纳入 `vitest 3.2.7`（与既有 /tmp
  安装同版本，行为不变）与 `tsx 4.23.13`（回归 CLI 入口 `node --import tsx`
  所需，此前仅为传递依赖）。
- `package-lock.json`：删除损坏条目 `@img/sharp-wasm32/node_modules/
  @emnapi/runtime`；npm install 重新生成完整条目（顶层
  `@emnapi/runtime@1.11.3` 已存在，嵌套空壳属历史 dedupe 残留）。
- 未采用 pnpm：npm 在 lock 修复后完全可用，无需引入第二包管理器。
- 安装后 `node_modules/vitest` 为**真实目录**（不再是 /tmp 符号链接）。

### 验证（本机实际执行，均在删除 /tmp/opsmind-vitest 之后）
1. `rm -rf node_modules && npm install` → 成功；
2. `npx vitest run` → **305 passed / 2 skipped**（51 文件；294 基线
   + 新增 11 例 + 既有文件 fixture 适配；miniflare D1 用例按惯例经批准在沙箱外
   执行，原因同 TASK-MVP2-04-TEST-REPORT §1）；
3. `npm run build`（vinext）→ 通过，含 `/api/v1/threads/:threadId/handoff`；
4. `npm run lint`（oxlint）→ 0 错误；
5. `npm ci` 与 `npm install` 均通过（lock 与 package.json 一致）。

## 改动文件清单
- `lib/eval/rounds.ts`（新）：重试口径聚合。
- `lib/eval/runner.ts`：rounds 接线、单轮/套件级默认值、逐轮执行与聚合。
- `lib/eval/types.ts`：`default_rounds` 契约。
- `lib/eval/report.ts`：三档报告 + rounds_detail + case_round 记录。
- `lib/eval/compare.ts`：新口径加载与判定矩阵、旧工件兼容。
- `scripts/regression/run.ts`：`--rounds`。
- `tests/regression/rounds.test.ts`（新，11 例）；
  `tests/regression/report.test.ts`、`tests/regression/compare.test.ts`
  fixture 适配。
- `package.json` / `package-lock.json`：vitest、tsx 正式入册 + lock 损坏条目修复。
- `docs/TASK-MVP2-07-TOOLING.md`（本文档）。

## 残留风险
- npm 10.9.8（hermes node 自带）在**其他**含不完整 optional-dep lock 条目
  的仓库上仍可能复现同类崩溃；升级 npm（≥10.9.9 或 11+）可根治。
  本仓库 lock 已清理，后续 npm 写入正常。
- live 重试口径只是把漂移显式化，不能消除漂移本身；flaky→fail 判退化的
  规则假设"固化失败更可能是真回归"，仍需人工复核（报告中已标注 A 侧
  不稳定）。DeepSeek 充值后建议按 R2 以 `--rounds 3` 重跑 42 例补证。
- rounds>1 时 result.jsonl 体积约为单轮的 rounds 倍（case_round 完整记录，
  仅 rounds>1 时输出），属可追溯性换取消耗，可接受。
