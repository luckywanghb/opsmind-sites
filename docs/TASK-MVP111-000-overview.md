# TASK-MVP111-000 — MVP1.1.1 稳定演示版（总卡）

Status: ST-01 本地基线已核、ST-02/ST-03 已开发并合入 main（2026-09-10）；ST-04/ST-05 待执行；未 push、未发布。

## 目标确认

MVP1.1.1 = 稳定演示版：同一组代表问题可稳定重复演示；失败后能恢复；页面展示与持久化事实一致。
来源：`research/mvp-next-plan-20260910.md` §5，用户在 2026-09-10 确认按此推进。

继续有效的决定：全部托管 Sites；示例问题只是入口；只读、证据约束、多轮、历史追溯；全部使用 Pro 模型；配置实验暂缓；本地验收后由有权限账号发布。

版本路线确认：MVP1.1.1 → MVP1.2a（回归与问题统计）→ MVP1.2b（最小试验闭环，需届时确认恢复实验入口）→ MVP2 单项（按失败分布三选一）。MVP1.2/MVP2 拆分见 `TASK-MVP12-MVP2-outline.md`。

## 基线证据（2026-09-10 本地核对）

- 代码基线：main@10d3bb1（领先 origin/main 4 个提交）+ 一批未提交的在途 Pro 切换改动（8 文件；处置见下）。
- 测试前提一：必须先 `npm run build` 生成 `dist/server/wrangler.json`，否则 config/D1 测试全部报缺文件。
- 测试前提二：wrangler/miniflare 需要 loopback 监听；沙箱内报 `listen EPERM 127.0.0.1`，会伪装成 5 个 config 测试失败。提权运行后真实结果才可见。
- 全量 `node --import tsx --test tests/*/*.test.ts`：159 项，153 通过，4 失败。4 项失败与 9 月 9 日 `docs/answer-display-test.md` 记录的既有 D1 失败逐名一致，在最新代码上复现成立（ST-03 对象）。
- `tsc --noEmit`：26 处类型错误，HEAD 与在途 diff 完全一致；来自 56dfe17 进度提交引入的 `ChatInput.runId`、`UiRunDetail.progressEvents` 契约未同步全部调用方（含 `app/api/v1/config/preview/route.ts`、`components/opsmind/ChatWorkspace.tsx` 两处应用代码）。归入 ST-02 范围。
- 在途 Pro diff 本身：config 11/11 绿，未引入新失败。其中 `LEGACY_BUILTIN_V1_ROUTES.STRONG` 被改成 pro，与“旧版本快照保持 flash 以验证恢复”的夹具语义冲突，待用户确认后处置。

## 任务拆分与依赖

| 编号 | 任务 | 类型 | 依赖 |
|---|---|---|---|
| ST-01 | 发布与验收基线核对 | 核查（父任务） | 本地部分已完成；线上部分待 Sites 可用后补 |
| ST-02 | 实时节点进度收尾 + tsc 清零 | 开发（k3-256k/high） | 无，可与 ST-03 并行 |
| ST-03 | D1 历史与故障恢复（四项失败根因） | 开发（k3-256k/high） | 无，可与 ST-02 并行 |
| ST-04 | 基础配置闭环核验（含 Pro 切换生效验证） | 核验为主 | ST-02/ST-03 冻结后 |
| ST-05 | 真实业务回归与演示验收（16 场景 + 8 改写/多轮） | 独立验收（新上下文） | ST-02/ST-03/ST-04 全部冻结后 |

## 本版明确不做

配置实验重开、自动 Prompt 优化、默认模型切换自动化、新工具、真实企业接入、写操作、向量检索、多租户、整体架构重写。

## 角色与模型记录

- 代码开发：k3-256k / high —— 用户 2026-09-10 显式指定，替代治理表中的 Developer Luna Max；属用户显式调度，非静默模型替换。
- PM/基线/集成/托管/发布：父任务线程。
- 独立验收（ST-05）：开发冻结后新上下文执行，避免既当运动员又当裁判。
- 线上发布：需用户确认后由有站点权限的账号执行；当前 Sites 接口曾返回 project not found，发布状态未核实，不写入结论。

## 验收口径

三层判定：安全与数据一致性硬门禁；业务用例是否到达预期合理终态（合理转人工/必要追问不算失败）；模型格式失败率与耗时分布。验收包：16 基础场景 + 8 自然改写/多轮；易波动关键用例重复运行；冻结后记录全部运行，不只展示最好一次。

## 集成记录（2026-09-10）

- `390174e` 在途 Pro 切换整理后提交：默认路由/内置 v2 快照切 Pro，生产网关恢复尊重已发布配置与环境变量覆盖，allowedModels 放开；LEGACY v1 保持 CHEAP/FALLBACK=flash、STRONG 跟随当前默认（与已提交快照契约测试一致）。
- `1fd9f4b` ST-03（k3-256k/high）：四项 D1 失败 = 1 个产品缺陷（终态写失败时占用不释放，runtime.ts 已修）+ 3 个夹具失配（工单守卫要求消息含工单号）；未改任何断言。报告：docs/mvp111-st03-storage-development.md。
- `b07b854` ST-02（k3-256k/high）：修复 finalize 整列覆盖 runtime_metadata 抹掉 progress_events 的真实缺陷；进度生命周期四环测试锁定；350ms 轮询结论保留；tsc 清零。报告：docs/mvp111-st02-progress-development.md。
- 合后验证（main@b07b854）：`npm run build` 通过；`tsc --noEmit` 0 错误；全量 `node --import tsx --test tests/*/*.test.ts`（提权 loopback）：165 项，163 通过，0 失败，2 跳过（均为需真实 DeepSeek 调用的 opt-in 用例）。`npm run lint` 在 components/ui/chart.tsx 有 3 处历史告警（0ca92d0 引入，非本轮）。
- 已知边界：main 领先 origin/main 7 个提交，未 push；Sites 发布与线上验收（ST-01 线上部分、ST-05 演示回归）待用户确认后进行。
