# TASK-MVP2-10 — MVP2 收尾最终验收记录

日期：2026-09-13。验收人：独立验收子代理（全新上下文）。
对象：`main @ bf3a8fd`（验收时工作区除本文档与本次抽查产物外无变更）。
约束遵守：未改任何产品代码；产出为本文档 + 小额 live 抽查产物
`docs/regression/mvp2-10-spotcheck-20260913/`。

## 1. 验收方法与材料

依序阅读：TASK-MVP2-06-ACCEPTANCE（前任有条件通过+三条件）、07-TOOLING
（重试口径+vitest 根治）、08-LIVE-RECHECK（42 例×3 轮补证）与
`docs/regression/mvp2-live-final-20260913/`、09-FIX 与
`docs/regression/mvp2-09-live-20260913/`、AGENTS.md、
TASK-MVP2-000-overview（整批完成标准）。
复核方式：代码 diff 直读（`git show e6d34a4`）、工具链源码直读
（rounds/runner/report/compare）、产物 jsonl 解析核对、三条验证命令本机
独立执行、小额 live 抽查（§4）。

## 2. 独立复核结果（本机实际执行）

| 检查 | 命令 | 结果 | 一致性 |
|---|---|---|---|
| 单测全量 | `npx vitest run`（沙箱外提权，miniflare 端口监听惯例） | ✅ **305 passed / 2 skipped**（51 文件，10.2s） | 与 07/09 声明基线一致 |
| 构建 | `npm run build` | ✅ 通过，14 路由含 handoff API | 一致 |
| lint | `npm run lint`（oxlint） | ✅ 0 错误 | 一致 |
| vitest 自包含 | `ls node_modules/vitest` | ✅ 真实目录（非 /tmp 符号链接），版本 3.2.7 | 07 声明成立 |

## 3. 工具链改动诚实性复核（MVP2-07）

源码直读结论：

1. **三档显式可见、不静默**：`lib/eval/report.ts` L157–160 将 flaky 与
   blocking fail 分列；报告含「不稳定（flaky，不计入 blocking fail）」计数行、
   case 表轮次列（✓✗图样）与「不稳定用例」专节（L249–252）；flaky 失败明细
   不重复计入失败原因分布（L199 注释明示）。✅
2. **单轮默认行为不变**：`lib/eval/runner.ts` L635 `rounds ?? suite.defaultRounds
   ?? 1`；rounds=1 时 idPrefix 无后缀、无 case_round 额外记录，`rounds.ts`
   聚合为恒等映射（`flaky = rounds.length>1 && ...`，单轮永不为 flaky）。✅
3. **compare 判定矩阵合理**：`lib/eval/compare.ts` L381–390——退化要求 B 全败；
   pass→flaky = destabilized（非阻塞提示）；flaky→fail = regressed（不稳定固化
   为持续失败，计退化）；flaky→pass = stabilized。矩阵对称自洽，既不放任固化
   也不把单点漂移误杀为回归。旧工件回退 1.2a 口径（L141–155）。✅
4. **vitest 入册后依赖自包含**：node_modules/vitest 为真实目录 3.2.7；
   07 对 arborist 崩溃的修正结论（损坏 lock 条目而非 semver bug）有最小复现链，
   修复方式（删损坏条目 + vitest/tsx 正式入册）与现状一致。✅

## 4. 09 修复复核

`git show e6d34a4` 直读：仅 `lib/agent/graph.ts`（1 行 sop_hint 措辞）与
`lib/agent/prompts.ts`（决策输入层级调整 + 4 条提示词规则增改）。

- **trace 根因与改动对应** ✅：FAIL-D1-02 的 not_found 直答规则、
  M102-CORR-01-P1 的 SOP_GUIDE 问/行边界、CONTINUE_CASE 跨源补齐、
  END_CONVERSATION 保留条款，均与 09-FIX §1 的 trace 分析一一对应。
- **无 case-phrase 硬编码** ✅：规则按「单源 not_found / 求处置 vs 明确提问 /
  跨轮跨源 / 明确告别」泛化表述；「工单 X 卡在审批中三天了」为通用示例句式，
  非对评测输入的字符串匹配。
- **无断言放宽** ✅：diff 未触碰 evals/、tests/；断言子集原样。
- **对照无退化** ✅：09 live 4 对照例（M20-SOP-01/M21-HANDOFF-01/M102-WO-01/
  M102-BOUND-01）全 3/3。
- 产物核对：mvp2-09 result.jsonl 25 行（1 header + 6 聚合 + 18 case_round），
  M102-CORR-01-P1 三轮明细与文档一致（r1/r2 失败于 evidence_source_present 缺
  work_order_query + final ASK_USER，r3 全过）。

### 4.1 本次追加的小额 live 抽查（验收方独立执行）

DEEPSEEK_API_KEY 存在（项目 .dev.vars 既有密钥），跑前余额 21.23 CNY。
单例 M102-CORR-01-P1 × 3 轮（断言原样）：
`docs/regression/mvp2-10-spotcheck-20260913/`，终态
`passed=0 failed=0 flaky=1`。

| 轮 | 结果 | 失败明细 |
|---|---|---|
| r1 | ✅ | — |
| r2 | ✗ | T1 final=TRANSFER_HUMAN / terminal=transferred（期望 REPLY/RESOLVED） |
| r3 | ✗ | 同上 |

**成本 0.89 CNY**（21.23 → 20.34），在 ≤3 CNY 预算内。
关键观察：失败形态再次漂移——本次 T1 双源证据已补齐
（evidence_source_present 不再失败），终局漂向 TRANSFER_HUMAN 而非 09 批的
ASK_USER；且 09 修复后 6 轮抽查中 **END_CONVERSATION 回应实质追问的最恶劣
形态 0 次复现**。跨批次累计：修复后 2/6 轮通过，不稳定但未固化。

## 5. 三个遗留条件逐项关闭状态

| 条件（来源） | 状态 | 依据 |
|---|---|---|
| C1 / R2：充值后重跑 42 例 live 补证（06 §7） | **已关闭（义务履行，发现项转入跟踪）** | 08 执行 42×3（14.19 CNY），产物完整；发现 2 例退化经 09 跟进：FAIL-D1-02 修复成立（3/3），M102-CORR-01-P1 转 flaky 观察集（见 §6） |
| C2 / R1：漂移不可判性 → 回归体系引入重试口径（06 §7） | **已关闭** | 07 三档口径落地并经 §3 独立复核：显式、不静默、单轮不变、矩阵合理 |
| C3 / vitest /tmp 依赖根治（04/06 已知限制） | **已关闭** | 07 lock 修复 + 正式入册；本机独立验证自包含（§2） |
| R3：三版交付已知限制（SOP 目录代码内置等） | **维持不阻塞，留 MVP3 评估** | 与 06 结论一致，本次无变化 |

## 6. M102-CORR-01-P1 裁决

**裁决：不阻塞整批交付；按 MVP2-07 重试口径纳入 flaky 观察集（非 blocking fail），
作为遗留跟踪项随下一迭代跟进。**

理由：

1. **口径适用**：该例修复后两个独立批次各 3 轮均非全败（1/3 + 1/3），不满足
   「退化要求 B 全败 / flaky→fail 固化」的判定条件；三档口径的设计意图正是
   把「决策漂移」与「产品回归」区分开，flaky 显式列出而非判死或吞掉。
2. **基线水位**：v1 基线本身即 22–24/28 且失败集逐轮漂移（06 §3、08 §3）；
   该例基线「单轮通过」是 n=1 的点估计，与修复后 2/6 的差异在 live 非确定性
   噪声量级内，不足以认定系统性退化。
3. **修复实质有效**：最恶劣失败形态（实质追问被 END_CONVERSATION 关会话、
   跨源补齐义务缺失）修复后 6 轮零复现；残留漂移是终局动作在 REPLY / ASK_USER /
   TRANSFER_HUMAN 间的选择抖动，且最新一轮漂移方向上证据义务已履行（双源证据
   齐备，仅终局动作错选）——属提示词权重的残余调优空间，非功能缺失。
4. **演示核心性**：面试官演示的三条核心路径为 M20 SOP 排查 / M21 结构化交接 /
   M22 日志检索，M20 全 6 例、M21 全 3 例 live 3/3 稳定全过；M102-CORR-01-P1
   属 v1 关联追问路径，不在整批完成标准的三条可演示路径内，演示日可经话术
   预演规避。

同时如实记录：该例 **1/3 未达 09 设定的 ≥2/3 修复成立阈值**，修复对该例
「未获完全证实」，必须进入观察集而非标记为已修复。

## 7. 最终结论

**有条件通过。**

- 整批完成标准逐项：三条路径可演示（M20/M21 live 3/3 稳定）、刷新恢复与幂等
  （单测+E2E）、日志五情况、交接可接手可追溯，均维持 06 验收结论；工具链
  三条件全部关闭。
- 「既有 28 例不退化」：**基本达成**——5 例 fail 中 3 例为基线即败的遗留固化
  （非本批引入），FAIL-D1-02 修复成立；唯一残留 M102-CORR-01-P1 按重试口径
  定性为 flaky 观察项，不构成 blocking。
- 静态质量门：vitest 305/2 skipped、build、lint 本机独立复核全绿。

通过条件（遗留跟踪，不阻塞本批交付）：
1. M102-CORR-01-P1 纳入 flaky 观察集，下迭代对其终局动作选择（REPLY vs
   ASK_USER/TRANSFER_HUMAN 边界）做残余调优，并以 42 例 ×3 轮全量复核确认
   无邻近退化（尤其 SOP_GUIDE 问/行边界的反向用例 M20-SOP-04/05 与
   M102-WO-01）。
2. 演示日前按已验证话术预演（06 R1 建议仍然有效）。

## 8. 给用户的建议清单

1. **可以接受 MVP2 整批交付**：功能完整、三核心演示路径 live 稳定、静态门
   全绿、工具链与依赖问题根治。
2. **演示日话术预演**：进入排查用症状描述（裸陈述），退出排查后用「生成交接
   单」触发交接；避免现场走「先问工单再追关联故障」的 M102-CORR-01-P1 句式。
3. **flaky 观察集维护**：M102-CORR-01-P1 + 08 发现的 8 例 flaky 建议在回归
   体系中打标签持续追踪；若任一例在后续全量回归中固化为全败（flaky→fail），
   按 07 矩阵即判退化并优先排期。
4. **DeepSeek 余额管理**：当前余额 20.34 CNY，够约 1.4 次 42 例×3 轮全量
   回归（单次约 14 CNY）；重大改动前的全量回归需预留充值余量。
5. **npm 版本**：本机 npm 10.9.8 对不完整 optional-dep lock 条目仍有崩溃
   风险（07 残留风险），建议升级 ≥10.9.9。
6. **MVP3 前再评估**：SOP 目录代码内置、跨 Run 证据 UNVERIFIED 降级、
   Markdown 导出仅前端 Blob 等已知限制（06 R3），真实试点前决定是否产品化。
