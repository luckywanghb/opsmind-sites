# MVP1.1 backend 静态审查

日期：2026-09-08。角色按调度请求为 Reviewer Astra / Low；不把自述当作实际模型证明。本次只读产品源码，仅写本报告；未运行测试、build、provider、真实 D1、Sites、浏览器或 git。独立 tester 的运行证据另行归档。

结论：草稿 preview 的版本追溯存在 P1 验收阻塞，修复前不能声称 MVP1.1 的所有 Run 都可按固定配置版本复现。另有三个运行/交付问题及一个输入错误映射问题。

## 可行动发现

1. **P1：草稿 preview 的配置从未持久化。** `lib/server/config/repository.ts:361` 的 `resolvePreview` 仅创建随机 `cfg-preview-*` 对象并返回；`getVersion`（305）只读取 `config_versions`。preview 路由将该 ID 写入 Run metadata，但没有保存内容。甚至在下一次保存 draft 之前，该 ID 的版本 GET/再次 preview 已返回不存在；保存下一 draft 后，旧知识、Prompt 和路由也无法恢复。违反执行契约中的固定版本、失败不丢配置版本、历史配置试验追溯要求。最小修复：在执行 Agent 前，将解析出的 draft 内容及 revision 存为 owner 绑定的不可变 preview snapshot，使用独立集合或明确 kind；版本读取及 `versionId` preview 支持该集合，但发布列表不得把 preview 当发布，active 不变。保存失败必须在 provider 前失败。读取的是一个已验证 revision 的完整对象，并发后续 draft 保存不得覆盖它。验收应覆盖 preview→保存新 draft→按旧 ID 读取/重跑内容一致、失败 preview 仍可读取、跨 owner 不可读、active 与已发布列表不变。

2. **P2：每次 chat 都加载最多 100 个完整历史版本。** `repository.ts:301` 的 `getActiveSnapshot` 调用 `read`；后者 286–291 `SELECT *` 并逐个 canonicalize 全部 snapshot，只为构造 summary。单配置预算 512 KiB，历史原始 JSON 可接近 50 MiB，另有解析/规范化/编码临时分配；历史增长使普通聊天产生无关 CPU/内存/传输成本，旧历史行损坏也能阻塞当前 active。最小修复：active 用 owner pointer 与 owner-version 查询或 join 直接读取，仅无 pointer 时返回 builtin，悬空 pointer 仍报错；设置页版本列表仅选 summary 列。这里没有实测超时/OOM，数量是源码预算推导。

3. **P2：FALLBACK 配置没有执行入口。** `lib/agent/graph.ts:112` 仅选择 CHEAP/STRONG；`lib/agent/model.ts:381` 按请求 profile 调用一次，异常直接抛出。FALLBACK 虽可编辑、保存并进入 metadata，却不可能影响当前 Agent。CHEAP 和 STRONG 则实际生效。最小交付修正是明确标注 FALLBACK 为预留未启用；若要求三路均执行，须先定义显式、有界、可追踪的触发策略再实现，不可私自添加 silent fallback 或把当前保留配置报告为已验收能力。

4. **P2：失败 Run 的构建身份错误。** `lib/server/runtime.ts` 的 `baseRun` 将 `build_sha` 固定为 `unknown`、`app_version` 固定旧值；仅成功的 `succeeded.runtimeMetadata` 才读取环境版本。模型/会话失败因此丢失实际构建归因，妨碍失败样本回归定位。配置 snapshot/version/revision 与 preview 标记已在 STARTED 前加入，后续失败保留这一点正确。最小修复是在 baseRun 就解析环境身份，成功沿用。另注意 gateway 构建缺 key 时发生在 executeChat/createStarted 之前，此类启动拒绝不会产生失败 Run；报告应区分它与已有 Run 的失败路径。

5. **P2：preview message 校验异常未转为客户端错误。** `lib/server/config/api.ts` 的 `parseConfigPreviewRequest` 直接调用 `boundedText(payload.message, 8000, 'message')`；该 helper 对缺失、空白、非字符串、超长值抛普通 Error，而非 ConfigValidationError。最小修复将其包为统一 422 CONFIG_VALIDATION_FAILED；不要让合法 JSON 中的错误 message 落入服务器错误。独立 tester 可验证状态码，不需要真实 provider。

## 其余静态核对

- 已阅读 AGENTS、执行契约、backend 实现说明、SOP 诊断，以及指定 config/runtime/routes/tools/graph/prompts/schema/D1 helpers。所有配置与反馈 HTTP 路由先 requireOwner；版本、draft、active、feedback SQL 带 owner，反馈创建还验证 owner 对 run 的所有权。
- draft UPDATE 使用 owner+revision CAS。publish/restore 在同一 D1 batch 内先消费 revision、用命名 CHECK 强制 SQL 失败回滚，再插入新 snapshot、更新 pointer。restore 复制源内容并记录来源 ID，没有更新旧版本。静态未发现同 revision 双成功或跨 owner 读取路径；真实 D1 原子性由独立 tester 证明。
- 生产 siteBindings 总是提供 D1 config repository；缺 DB 明确失败，不回退 mock。chat 解析一次 snapshot，runtime 闭包注入知识；空知识数组不会通过 `??` 回退内置知识。节点 Prompt 是追加到固定约束的业务指令，七个 ModelTask 都有消费。白名单 route 被传入 gateway，实际 provider 收到 route.model。
- 四个模型可见 `input_schema` 与请求校验的键、必填、长度及非空约束相符：knowledge 必须 query，可选 system_id；incident 至少一个范围字段；额外键拒绝。提示消费 registry.describe，因此新增 input_schema 可见。JSON Schema 的 Unicode 长度定义与 JS UTF-16 length 存在通用边缘差异，但未发现本次 SOP 合同的原始缺口仍存在。
- db/schema 与 0001 的四张新增表、索引、CHECK 对应。没有运行时 CREATE TABLE。builtin-v1 为代码生成基线，当前无历史 builtin 存储；将来 bump ID 时需保留旧内容读取能力，不能只改常量而宣称所有旧版本永久可复现。

修复后的发布决定仍需独立 tester 的 D1、真实 provider 与 UI 证据；本报告不能替代这些证据。

## 修复冻结后的复审闭合（2026-09-08）

本节覆盖上面的初审结论。重新静态读取实现、0002、backend 实现说明及独立报告，并只读查看关联测试断言；没有重复执行测试，也没有调用 provider/build/browser/Sites。

| 初审项 | 复审状态与证据 |
| --- | --- |
| P1 preview 不可追溯 | **源码闭合。** `repository.ts:439` 在返回 snapshot、启动 Agent 前 await 持久化；新增 `config_preview_snapshots` 保存完整不可变内容、owner、draft revision。`getVersionEntry:358` 支持 owner 绑定读取，preview route 使用 entry 恢复原 revision，后续 draft 保存不影响旧行。published 列表只查 config_versions；restore:503 使用 getPublishedVersion，不能误把 preview 发布恢复。写入失败抛配置持久化错误，调用顺序阻止 provider 执行。0002 必须随部署应用。 |
| P2 全历史读取 | **源码闭合。** `getActiveSnapshot:353` 直接读 activeSnapshot，使用 pointer 查询及一个目标 snapshot 查询，不读 draft/历史；这是两次有界查询，而非单条 SQL。`read:339` 仅选版本 summary 列，versionSummary 不再解析 JSON。悬空 active pointer 仍失败，不回退 builtin。 |
| P2 FALLBACK 未执行 | **保留事实，非自动回退实现。** backend 说明已明确它是 reserved slot；graph 没有新增调用。按 PM 指令，当前不要求新增回退策略或额外模型调用。复审时 UI 文件仍有 `FALLBACK: '回退'`，未找到预留提示；UI 交付标注由 PM/UI 验收闭合，不能声称已完成自动回退功能。 |
| P2 失败构建 metadata | **源码闭合。** runtime baseRun:214 在 STARTED 前从环境读取并限制 build/app 字段长度，失败和成功共享初始身份。backend 测试有 failed preview 的 build_sha/app_version 断言。 |
| P2 preview message 错误映射 | **源码闭合。** config/api.ts:79–84 捕获 boundedText 异常并抛 ConfigValidationError，映射统一 422；backend 测试存在 typed client error 断言。 |

独立报告记录隔离 D1 7/7 通过；backend 实现报告记录 5/5 通过。前者覆盖旧数据迁移、CAS/owner、preview 保存后重读、知识/Prompt/route 控制流、失败 provenance 与 feedback；后者源码额外覆盖失败 preview 后重读和构建身份。本复审引用这些既有结果，不宣称亲自重跑。ControlledProvider 证据不是 live provider，HTTP/Worker/build/UI 仍按 PM 统一验收。

在上述修复范围未发现新的后端发布阻塞；初审 P1 已闭合。FALLBACK 保持预留、UI 明示未启用，及未来 builtin 版本长期读取策略的边界仍应如实保留。
