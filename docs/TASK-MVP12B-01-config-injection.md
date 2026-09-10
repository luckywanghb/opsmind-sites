# TASK-MVP12B-01 — 回归执行器配置注入

Status: 待派发。

## 目标

回归套件可以针对**指定配置快照**运行（而非恒跑 builtin），从而支持"修改一处知识/Prompt → 同组回归"的对比前提。

## 共享契约（总卡 TASK-MVP12B-000 已冻结）

- `RunnerOptions` 新增可选 `configuration?: ConfigSnapshot`；缺省 = builtin，行为与 1.2a 完全一致（回归保护）。
- 注入时 runtimeFor 必须：
  1. 把 `configuration` 挂到 runtime（`buildSiteRuntime` 的同款语义，参考 `lib/server/runtime.ts` 第 120-130 行：configuration 传入 runtime、知识文档进 ToolRegistry）；
  2. ToolRegistry 改用 `defaultToolRegistrations({ knowledgeDocuments: configuration.knowledgeDocuments })`；
  3. 路由 model 名取自 `configuration.routes[profile].model`，provider 仍强制为录制 provider（selftest=Mock、live=DeepSeek 录制包装）——实际调用链不变，配置里的 routes 只作身份标签。
- configIdentity 已由 run 的 runtimeMetadata 记录（`configuration_snapshot_id`/`configuration_version_id`），注入后须自动反映快照身份，测试锁定。

## 范围

1. `lib/eval/runner.ts`：`RunnerOptions.configuration` + runtimeFor 注入装配。
2. `scripts/regression/run.ts`：新增 `--config <snapshot.json>`；读取并用**既有** `canonicalSnapshot` 校验（在 `lib/server/config/` 内，若未导出则做最小导出/抽移，不得复制一份校验逻辑造成漂移）；校验失败给可操作报错（退出码 2）。
3. `tests/regression/config-injection.test.ts`：
   - 缺省配置：行为与 1.2a 基线一致（既有 selftest e2e 不劣化即覆盖）；
   - 注入快照：selftest 跑通，run 记录的 snapshot_id/version_id = 注入快照身份；
   - 注入知识文档：knowledge 工具可见注入文档（可用工具调用结果或注册表断言）；
   - 非法快照文件：CLI 拒绝且信息可操作。
4. `docs/mvp12b-01-config-injection-development.md`：设计、复用点、验证证据、已知局限。

## 边界

只改/新增：`lib/eval/runner.ts`、`scripts/regression/run.ts`、`tests/regression/config-injection.test.ts`、`lib/server/config/*`（仅导出/抽移，不改行为）、`docs/mvp12b-01-config-injection-development.md`。**不动** `lib/eval/report.ts`、`lib/eval/assertions.ts`、`lib/eval/checks.ts`（M12B-02 在并行开发，避免冲突）；其他产品代码不动；确需越界先停下写进报告。

## 验收

- `tests/regression` 全绿；全量 `node --import tsx --test tests/*/*.test.ts` 不劣化（基线 196 测试 / 194 通过 / 0 失败 / 2 跳过，需 miniflare loopback 提权）。
- `tsc --noEmit` 0 错误；`npm run lint` 无新增告警；`npm run build` 通过。
- selftest CLI 带 `--config` 实跑一次，产物落 `docs/regression/` 并在报告中说明。
