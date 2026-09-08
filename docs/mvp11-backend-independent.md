# MVP1.1 后端独立验收报告

日期：2026-09-08

独立测试文件：[tests/independent/config-acceptance.test.ts](/Users/hongbo/vscode/agent/opsmind-sites/tests/independent/config-acceptance.test.ts)

本轮只新增上述独立测试和本报告。测试使用 `getPlatformProxy` 的 `persist:false` 隔离 D1；没有连接真实生产数据库，没有写入 Sites，也没有向 DeepSeek 或其他 provider 发请求。

## 执行结果

通过的检查：

1. 在旧 `0000` 数据库中先写入已有成功运行、步骤、证据、会话、两条会话 turn 和 checkpoint，再执行 `0001`，迁移后全部读回；未配置 owner 返回 `builtin-v1` 基线。
2. 两个 owner 的 draft、active、历史版本相互隔离；并发 draft save 和并发 publish 各只有一个成功者，另一个得到 `ConfigRevisionConflictError`。发布响应保留被接受的 snapshot/draft 对，后续修改不改变该响应；旧版本仍不可变，restore 生成新 revision、新发布并保留 `restoredFromVersionId`。
3. preview 生成的 snapshot 在草稿继续变化后仍可按返回的 `versionId` 读取，并且不出现在 active 的 published `versions` 列表、不改变 active pointer。该检查依赖当前新增的 `0002_mushy_omega_flight.sql`（`config_preview_snapshots`）。
4. 配置 preview runtime 使用自定义知识文档，过滤 `RETIRED` 文档；自定义业务 Prompt 出现在对应节点请求中；配置的 allowlisted route model 传给可控 provider；运行 metadata 记录 snapshot/version/draft revision/preview 身份，未写入知识或 Prompt 内容；运行只产生独立的新 thread/run，active 不变。
5. 非 allowlisted model 被拒绝；显式空知识列表保持为空并返回 `not_found`；允许模型集合仍为 `deepseek-v4-flash`、`deepseek-v4-pro`。
6. 配置生产 chat 的可控 provider 失败后，失败 Run 仍保存配置 snapshot/version provenance、`preview=false` 和 `MODEL_INVOCATION_FAILED`；会话保留 USER turn，释放 active run claim，没有伪造 assistant/checkpoint。
7. feedback 只能绑定创建者 owner 的已存在 Run；其他 owner 的 list/get 返回空或 null，跨 owner create/update 分别得到 `FeedbackRunNotFoundError`/`FeedbackNotFoundError`，创建者仍可更新回归样本。

实际命令及结果：

```text
npx oxlint tests/independent/config-acceptance.test.ts
  通过（无 lint 输出）

node --import tsx --test tests/independent/config-acceptance.test.ts
  7 tests, 7 passed, 0 failed
```

测试中的模型部分是 `ControlledProvider` adapter 验证配置到 graph/gateway 的控制流，不是 live model 验收。完整 Worker build、HTTP edge route 与 live provider 验收仍由 PM 在 UI/tools 冻结后统一执行；本报告没有把它们计为通过。

## 迁移注意事项

旧数据验收严格按 `0000 → 0001` 顺序执行，并在 `0001` 后读回旧运行和会话。当前 preview 持久化实现还需要随后应用 `0002_mushy_omega_flight.sql`；如果部署只应用 `0001` 而代码已包含 preview 持久化读写，会得到 `CONFIG_PERSISTENCE_UNAVAILABLE`。`0002` 已在 migration journal 中登记，发布时应通过标准增量迁移顺序应用。
