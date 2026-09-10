# M12B-01 回归执行器配置注入 — 开发报告

日期：2026-09-10 · 分支：task/mvp12b-01-config-injection · 执行：k3-256k/high

## 目标回顾

让回归套件可以针对**指定配置快照**运行（而非恒跑 builtin），支撑"修改一处知识/Prompt → 同组回归"的对比前提。缺省行为必须与 1.2a 完全一致（冻结契约）。

## 设计

### 执行器（lib/eval/runner.ts）

- `RunnerOptions` 新增可选 `configuration?: ConfigSnapshot`。类型取自共享契约 `lib/config/contracts.ts`；调用方负责传入已 canonicalize 的快照（runner 不重复校验，避免逻辑漂移）。
- `runtimeFor` 注入装配，逐条对齐 `buildSiteRuntime`（lib/server/runtime.ts:117-133）语义：
  1. `configuration` 挂到 `SiteRuntime.configuration` —— `baseRun` 会自动把 `configuration_snapshot_id` / `configuration_version_id` 写进 `runtimeMetadata`，case 的 `configIdentity` 随之反映注入身份；`executeChat` 也会自动启用 `configuration.prompts`（`useConfiguredProfiles`），即注入后 Prompt 与知识同时生效，与线上 preview 语义一致。
  2. ToolRegistry 改用 `defaultToolRegistrations({ knowledgeDocuments: configuration.knowledgeDocuments })`。
  3. 路由 model 名取自 `configuration.routes[profile].model`，provider 仍强制为录制 provider（selftest=Mock、live=DeepSeek 录制包装）——实际调用链不变，routes 只作身份标签（冻结契约）。
- 缺省路径（不传 `configuration`）与 1.2a 逐字节一致：`configuration` 字段不挂在 runtime 上、ToolRegistry 用默认装配、routes 用原有 label。

### CLI（scripts/regression/run.ts）

- 新增 `--config <snapshot.json>`：读取文件 → `JSON.parse` → **既有** `canonicalSnapshot` 校验+规范化；任何失败输出 `setup error: invalid configuration snapshot at <path>: <具体字段原因>`，退出码 2（可操作报错）。
- 校验通过的快照以 `configuration` 传入 `runRegressionSuite`。校验发生在 D1/miniflare 启动之前，非法文件不会触碰基础设施。

### 最小导出（lib/server/config/index.ts）

- 仅追加一行 `export { canonicalSnapshot } from './validation';`。校验逻辑零复制、零改动。

## 复用点

| 复用 | 来源 | 用途 |
|---|---|---|
| `canonicalSnapshot` | lib/server/config/validation.ts（经 index.ts 最小导出） | CLI 快照校验，与仓库/preview 读取完全同一实现 |
| `builtinSnapshot` | lib/server/config/defaults.ts | 测试构造注入快照的基座（只覆盖 id/知识文档/routes） |
| `defaultToolRegistrations({ knowledgeDocuments })` | lib/agent/tools.ts | 注入知识文档进 ToolRegistry，同 buildSiteRuntime |
| `SiteRuntime.configuration` 语义 | lib/server/runtime.ts | configIdentity / prompts 自动生效，runner 零额外记录代码 |
| `defaultRoutes` + 录制 provider 包装 | lib/agent/model + runner 既有 | provider 强制录制、model 仅身份标签 |

## 测试（tests/regression/config-injection.test.ts）

3 个测试：

1. **缺省基线**：不传 configuration 跑标记套件 —— 注入标记文档不可见（not_found，case 诚实失败），`configIdentity` = `builtin-v2`，route label 保持 1.2a 的 `deepseek`。回归保护锁定。
2. **注入生效**：注入快照（含标记文档 `KINJ-MARKER-01` + routes 全部 `deepseek-v4-flash`）—— case 通过；knowledge_search 命中注入文档（`document_id` 证据断言通过，证明 ToolRegistry 换血）；`configIdentity.configuration_snapshot_id/version_id` = 注入身份；`cheap/strong/fallback_profile` = `deepseek-v4-flash`；usage 仍为 null（实际调用链仍是 Mock，provider 未被配置改变）。
3. **CLI 拒绝非法快照**：`--config` 指向非 JSON 文件 / 非法快照对象，均退出码 2，stderr 含 `invalid configuration snapshot` 与文件路径（可操作）。子进程实跑 CLI，不走 loopback。

### 测试 D1 harness 说明

本沙箱禁止 loopback listen，miniflare 报 `listen EPERM`。测试文件内的 D1 harness 因此用 `node:sqlite` 内存库实现了仓储层实际用到的最小 D1 面（`prepare().bind()` + `run()/all()/first()` + 事务化 `batch()`），migration 用同一份 `drizzle/0000_many_cloak.sql`。该 shim 只服务本文件；真实 miniflare 路径由既有 `selftest-e2e.test.ts` 保持权威（本环境跑不了，见已知局限）。

## 验证证据

- `npx tsc --noEmit`：0 错误。
- `npm run build`：通过。
- `npm run lint`：无新增告警 —— 全部 19 条存量 error 均在 `components/ui/*` 与 `hooks/use-mobile.ts`（本任务未触碰）；对改动文件单独 `oxlint` 0 问题。
- 新增测试：`node --import tsx --test tests/regression/config-injection.test.ts` → **3 pass / 0 fail**。
- `tests/regression` 目录：22 pass / 4 fail / 0 skip —— 4 个失败全部是 `selftest-e2e.test.ts` 的 miniflare `listen EPERM`（环境限制，与基线一致，与本次改动无关）。
- 全量 `node --import tsx --test tests/*/*.test.ts`：199 tests / 153 pass / **44 fail** / 2 skip —— 44 个失败经逐条核对全部为 `listen EPERM`（loopback 类用例在本沙箱的预期失败），其余 153 个非 loopback 用例全绿，含本次新增 3 个。
- CLI 负路实跑（非法快照文件）：退出码 2、报错含路径与字段原因（测试 3 覆盖）。

## 已知局限 / 需父任务提权复跑

1. **CLI `--config` 正路实跑（验收项）未完成**：CLI 的默认 D1 harness 走 miniflare，本沙箱 `listen EPERM`，产物未能落入 `docs/regression/`。注入快照文件已备好（可由 `builtinSnapshot()` + 覆盖 id/知识文档/routes 经 `canonicalSnapshot` 生成，见测试 `injectedSnapshot()`），提权后一条命令即可产出：
   `node --import tsx scripts/regression/run.ts --suite scripts/regression/fixtures/selftest-suite.json --mode selftest --script scripts/regression/fixtures/selftest-script.json --config <snapshot.json> --out docs/regression/mvp12b-01-config-injection`
2. **miniflare 基线需提权复跑**：`tests/regression/selftest-e2e.test.ts`（1.2a 基线保护）与全量套件中 44 个 loopback 用例在本环境无法执行，需父任务提权复跑确认基线 196 tests / 194 pass / 0 fail / 2 skip 不劣化。本任务的等价行为已由 node:sqlite harness 覆盖验证。
3. node:sqlite harness 是最小 D1 面实现（无 `raw()`/`exec()`/`withSession`），仅覆盖仓储层当前用量；仓储层未来新增 D1 面调用时需同步 shim 或回到 miniflare。
4. live 模式 + `--config` 未实跑（需 `DEEPSEEK_API_KEY`，用户侧遗留）；缺 key 诚实报错路径未触碰（既有测试锁定）。

## 边界遵守

改动仅限任务卡写集：`lib/eval/runner.ts`、`scripts/regression/run.ts`、`tests/regression/config-injection.test.ts`（新增）、`lib/server/config/index.ts`（仅一行导出，行为零改动）、本文档。未触碰 `lib/eval/report.ts` / `assertions.ts` / `checks.ts`（M12B-02 并行写集）。
