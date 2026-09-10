# TASK-MVP12B-000 — MVP1.2b 优化可验证（总卡）

Status: 开发完成并集成验证通过（2026-09-10，main `62fbf64`）；用户已确认"把 1.2 的版本都处理完"，1.2b 开发授权成立。

## 集成记录（2026-09-10）

- M12B-01 `d3cd357` / M12B-02 `e411b57` / M12B-03 `b232591` 已合入 main；worktree 与任务分支已清理。
- 集成验证：`npm run build` ✓、`tsc --noEmit` ✓、全量 209 测试 207 通过 / 0 失败 / 2 跳过（基线 196 + 新增 13，无劣化）。
- CLI `--config` 正路实跑完成（M12B-01 唯一遗留验收项）：注入快照跑 selftest 套件 3/3 通过，`configIdentity` 正确记录注入身份，产物在 `docs/regression/mvp12b-01-config-injection/`。
- 全链路冒烟：builtin 基线 vs 注入快照 → compare 出报告（改善 0 / 退化 0 / 持续通过 3，"无退化"小节与小样本声明在位），产物在 `docs/regression/mvp12b-chain-smoke/`。
- M12B-03 越界说明（已审）：两个 UI 测试在暂停期断言"无试验入口"，与恢复任务直接矛盾，做了最小断言翻转（锁定恢复后导航 5 项 + `tab=experiments` 直达），未放宽口径 —— 判断为合理。
- 遗留执行步骤（用户侧）：live 回归需 `DEEPSEEK_API_KEY`；UI 浏览器冒烟清单见 `docs/mvp12b-03-experiment-entry-development.md`。

## 目标

可展示"发现问题 → 定位原因 → 修改一个因素 → 同组回归 → 判断是否更好"的完整证据链。完成标志（计划原文）：能从一条真实失败 Run 开始，找到失败环节，修改一处配置，展示整个固定测试集的前后差异（**必须展示退化，不能只展示变好的单例**），再明确决定是否发布。

## 既有资产（不重建）

- 1.2a 回归执行器：`runRegressionSuite` + CLI（selftest/live）+ `result.jsonl`/`report.md` 产物 + 每次 run 记录 `configIdentity`（snapshot_id/version_id）。
- preview API：`POST /api/v1/config/preview` 支持单条消息 × 指定版本快照/草稿。
- 配置仓库：草稿/发布/版本/恢复 + `resolvePreview` + `canonicalSnapshot` 校验；`GET /api/v1/config/versions/[versionId]` 可取版本快照。
- UI：`ExperimentPanel`（单次 preview + 双版本 A/B + 重试 + 转反馈）代码完整在 `SettingsWorkspace.tsx` 内，仅导航入口被移除；反馈面板"用于试验"回调被 `void` 禁用。
- 反馈样本系统：Run 标注 → 可复用样本。

## 差距分析（1.2a 完成后实测代码缺口）

1. 回归执行器恒跑 builtin 配置：`runtimeFor` 不挂 `configuration`，ToolRegistry 不带 `knowledgeDocuments` —— 无法回答"改了知识/Prompt 后整组是否更好"。
2. 无对比引擎：两次运行的 `result.jsonl` 无法逐样本对齐比较改善/退化/持平。
3. 试验入口不可达：导航数组缺 `experiments` 项；反馈→试验链路断开。

## 任务拆分

| 编号 | 任务 | 产物 | 写集 |
|---|---|---|---|
| M12B-01 | 执行器配置注入 | `RunnerOptions.configuration?: ConfigSnapshot`；CLI `--config <snapshot.json>`；注入后 configIdentity/知识文档生效 | `lib/eval/runner.ts`、`scripts/regression/run.ts`、`tests/regression/config-injection.test.ts`、`docs/mvp12b-01-*.md`；允许最小导出调整 `lib/server/config/*` |
| M12B-02 | 对比引擎 + 报告 + CLI | `lib/eval/compare.ts`；`scripts/regression/compare.ts`；compare.json + compare.md（含退化小节与小样本声明） | `lib/eval/compare.ts`、`scripts/regression/compare.ts`、`tests/regression/compare.test.ts`、`docs/mvp12b-02-*.md` |
| M12B-03 | 恢复精简试验入口 | 导航恢复 experiments；反馈→试验重新接线；暂缓文案更新 | `components/settings/SettingsWorkspace.tsx`、`docs/mvp12b-03-*.md` |

## 冻结契约（子任务必须遵守）

- 对比输入解耦：compare 只读两个运行目录（result.jsonl），**不重跑**；同 `suiteId`+`suiteVersion`+`mode` 才可比，否则拒绝并说明。
- case 级翻转口径：blocking 断言全过 ↔ 存在失败 之间的翻转定义 改善(fail→pass)/退化(pass→fail)/持续通过/持续失败；逐断言翻转明细另列。
- 报告必须含"退化"小节（为空也要明示"无退化"）+ "小样本结果仅代表该测试集"声明。
- 配置注入缺省行为与 1.2a 完全一致（不传 configuration = builtin）。
- 注入配置时模型路由的 provider 仍走 runner 录制/真实 provider；`configuration.routes` 的 model 名仅作为身份标签与实际调用记录 —— 对比双方 mode 相同即满足"同模型"前提，报告展示双方 configIdentity。
- 试验全程不修改正式配置：compare 只读快照文件；UI preview 本就只读。
- 快照文件获取途径（维护者手工）：设置页版本详情 / `GET /api/v1/config/versions/{versionId}` 响应中的 snapshot 保存为 JSON 文件。UI 导出按钮**不做**。

## 验收口径

- `tsc --noEmit` 0 错误；`npm run build` 通过；全量 `node --import tsx --test tests/*/*.test.ts` 不劣化（基线 196 测试 194 通过 / 0 失败 / 2 跳过）；`npm run lint` 无新增告警（`components/ui/*` 既有告警不算新增）。
- selftest 端到端：注入配置跑套件 → 两份结果 → compare 出报告，全链路确定性。
- live 模式缺 key 诚实报错的行为不回退。

## 边界（本版不做）

模型切换纳入默认对比、LLM 裁判、自动发布/自动优化、指标平台、UI 侧整组回归触发器、真实企业接入。

## 用户侧遗留（不在本轮开发）

- live 整组回归需 `DEEPSEEK_API_KEY`（用户提供后执行）。
- push 与 Sites 发布由用户确认后另行执行。
