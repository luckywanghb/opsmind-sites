# TASK-MVP12B-03 — 恢复精简试验入口（UI）

Status: 待派发。

## 目标

按 1.2b 计划"复用已有 preview/A/B/快照接口，恢复精简入口，不再重建配置平台"：让设置页的试验面板重新可达，反馈样本能一键载入试验。

## 现状（已核对代码）

- `ExperimentPanel`（`SettingsWorkspace.tsx` 第 872 行起）功能完整：单次 preview（draft/version 两种来源）、双版本 A/B 对比、单条重试、转反馈。
- 导航数组（约第 128 行）只有 knowledge/prompts/models/feedback —— `experiments` 项被移除导致面板不可达。
- `FeedbackPanel` 内 `void onUseForExperiment;`（约第 1198 行）禁用了反馈→试验链路，并有"配置试验功能暂缓开放"文案。

## 范围

1. 导航数组恢复 `experiments` 项（label 建议"配置试验"，icon 从已引入的 lucide 图标中选，不新增依赖）。
2. 删除 `void onUseForExperiment;` 禁用行，把回调接回按钮（按钮若已隐藏则恢复渲染）。
3. 反馈面板的"暂缓开放"文案更新为入口已恢复的中性描述（如"可将样本载入配置试验面板运行预览/对比"）。
4. 试验面板顶部加一句常驻说明（若已有等价文案则不重复）："试验为只读预览与对比，不会修改正式配置；发布需在版本栏目人工操作。"
5. 代码级核验 preview/A/B 在 draft 与 version 来源下的调用链完整（handleSubmit → API → 状态回填），不新增试验类型、不改既有面板逻辑。
6. `docs/mvp12b-03-experiment-entry-development.md`：改动点、文案前后对照、核验记录（含哪些项只能浏览器冒烟，留给父任务/用户）。

## 边界

只改：`components/settings/SettingsWorkspace.tsx`、`docs/mvp12b-03-experiment-entry-development.md`。不动 API、不动配置仓库、不做自动发布、不做整组回归 UI。确需越界先停下写进报告。

## 验收

- `tsc --noEmit` 0 错误；`npm run build` 通过；`npm run lint` 无新增告警；全量测试不劣化（196 / 194 通过 / 0 失败 / 2 跳过）。
- `settingsSectionHref`/`?tab=experiments` 直达可用（URL 参数路由若存在则需覆盖）。
- 报告中明确列出浏览器冒烟清单（供发布前人工过一遍）。
