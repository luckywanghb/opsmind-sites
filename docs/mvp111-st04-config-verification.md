# MVP1.1.1 ST-04 — 基础配置闭环核验报告

日期：2026-09-10。核验基线：main@adbebee（含 390174e Pro 切换、1fd9f4b ST-03、b07b854 ST-02）。本轮为代码级核验；浏览器走查与线上核验列入发布后验收，未在本轮执行。

## 证据套件（提权 loopback 后运行）

`node --import tsx --test tests/config/backend.test.ts tests/config/shared-prompts.test.ts tests/independent/config-acceptance.test.ts tests/independent/settings-acceptance.test.ts tests/ui/settings-state.test.ts tests/ui/config-client-contract.test.ts`

结果：**32 项全部通过，0 失败**。全量 165 项同日结果：163 通过 / 0 失败 / 2 跳过（opt-in 真实模型用例）。

## 验收点对照

| 验收点 | 证据 | 结论 |
|---|---|---|
| 知识 / Prompt / 模型栏目可进入 | `components/settings/SettingsWorkspace.tsx` 三栏目（知识内容、业务 Prompt、模型路由）在册；配置实验与 A/B 入口未出现（暂缓决定生效）；`tests/ui/settings-state.test.ts`、`tests/ui/config-client-contract.test.ts` 通过 | 通过 |
| 草稿保存、发布、版本恢复 | `tests/config/backend.test.ts`：owner 作用域 CAS、不可变快照、restore、隔离 preview 全绿；UI 文案明确“保存草稿不会立即影响运行，发布后才对后续请求生效”“恢复会从历史快照生成新的发布，原版本不会被修改” | 通过 |
| 修改后新 Run 使用预期配置 | `tests/independent/config-acceptance.test.ts`：“a configured snapshot reaches knowledge tools, business prompts, and run provenance”通过；390174e 后 `buildProductionGateway` 尊重已发布配置路由与环境变量白名单覆盖——该用例在 10d3bb1 上为红，合入 Pro 提交后转绿 | 通过 |
| 旧 Run 配置身份可追溯 | 同上 provenance 断言；`lib/server/config/repository.ts` 版本快照不可变 | 通过 |
| 共享默认与个人配置生效关系 | `tests/config/shared-prompts.test.ts`：共享默认锁定、legacy v1 快照契约（CHEAP/FALLBACK 固定 flash、STRONG 跟随当前默认）；`backend.test.ts`：owner 隔离与 allowedModels 白名单（现含 flash/pro 两个已登记 ID） | 通过 |
| 失败有可操作提示 | `settings-state`/`config-client-contract` 覆盖加载、错误与空态；未重开实验平台 | 通过 |

## 结论与剩余项

代码级闭环核验通过，无新增阻塞项。剩余两项不属本轮代码核验：

1. 设置页浏览器走查（三栏目实际操作一遍草稿→发布→恢复→新对话验证）——随发布后验收执行。
2. 线上 shared-prompt 生效与 Pro 实际调用核验——`shared-prompt-flow-live`、`format-reliability-compare` 两个 opt-in 用例需真实 DeepSeek 调用，设 `OPSMIND_RUN_SHARED_PROMPT_LIVE=1` / `OPSMIND_RUN_FORMAT_MODEL_COMPARE=1` 后运行，建议在发布后验收窗口执行并留存结果。
