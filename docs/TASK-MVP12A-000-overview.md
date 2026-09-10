# TASK-MVP12A-000 — MVP1.2a 问题可衡量（总卡）

Status: 开发完成并集成验证通过（2026-09-10，main `61fa537`）；线上 MVP1.1.1 发布校验已通过（Sites 版本 14，用户实测全过）。

## 集成记录（2026-09-10）

- M12A-01 `0aed649` / M12A-02 `a55ab81` 已合入 main；worktree 与任务分支已清理。
- 集成验证：`npm run build` ✓、`tsc --noEmit` ✓、全量 196 测试 194 通过 / 0 失败 / 2 跳过（opt-in 真实模型用例）。
- 集成审查发现并修复一处语义鸿沟：套件终态用任务级词汇 `RESOLVED`，运行时发 `completed`，大小写折叠无法覆盖；断言层新增别名归一（`completed ≡ RESOLVED`，双向），已加锁定测试（`61fa537`）。
- 遗留执行步骤（用户侧）：live 模式整组回归需 `DEEPSEEK_API_KEY`，命令见 `docs/TASK-MVP12A-02-runner.md` 与 `docs/mvp12a-02-runner-development.md`。

## 目标

可展示“发现问题 → 定位原因 → 修改一个因素 → 同组回归 → 判断是否更好”的前半段：知道哪些问题经常失败、失败在哪里。本阶段只做 1.2a；**1.2b（恢复精简试验入口）需用户届时确认，不在本轮开发**。

## 既有资产（不重建）

- `evals/golden-v0.3.json`：golden 用例格式（16 种断言类型），此前无统一执行器，只有 d1-composition 的硬编码流程。
- `lib/scenarios/catalog.ts`：16 个演示场景，自带 acceptance 元数据（outcome/requiredTools/terminalAction/…），本就为测试巡检设计。
- 反馈样本：绑定 owner run，可更新为回归样本（`tests/config/backend.test.ts` 已覆盖该路径）。
- 共享契约：`lib/eval/types.ts`（golden 兼容超集，新增 origin + expected_behavior）。

## 任务拆分

| 编号 | 任务 | 产物 |
|---|---|---|
| M12A-01 | 版本化回归集 | `evals/regression-v1.json`（16 场景 + ≥4 失败样本 + 8 改写/多轮）+ `lib/eval/suite.ts` 加载校验 + `tests/evals/` |
| M12A-02 | 执行器 + 断言求值 + 规则检查 + 报告 | `lib/eval/{assertions,checks,runner,report}.ts` + `scripts/regression/run.ts` CLI + `tests/regression/` |

## 验收口径

- 回归集：schema 校验通过；16 个 catalog 场景全覆盖（origin 引用）；每个 case 有运行前冻结的 expected_behavior；断言只用 16 种已支持类型。
- 执行器：selftest 模式（脚本化 mock provider）确定性全绿；live 模式需 `DEEPSEEK_API_KEY`，缺 key 诚实报错（沿用 NO SILENT FALLBACK），不静默 mock。
- 报告：合理终态通过率、证据校验、无根据断言抽查标记、格式失败率、追问轮数、端到端耗时、usage/成本（取不到标“未知”）、失败原因分布。
- 合理转人工/必要追问不按失败计——由 case 的 expected_behavior 与断言表达。
- 不做：LLM 裁判、指标平台、UI、实验入口、自动优化。

## 执行注记

- 运行依赖 miniflare loopback，测试/执行需提权（沙箱报 listen EPERM 时提权重跑）。
- 本阶段的“整组真实回归”需要 DeepSeek key；本地不具备时只交付机器 + selftest 证据，真实运行作为用户侧执行步骤。
