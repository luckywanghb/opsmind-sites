# 格式可靠性开发说明

日期：2026-09-08

本轮修复针对共享 `builtin-v2` 真实流程中出现的结构化输出格式波动，以及终态计划引用当前证据时的 grounding 失败。固定 JSON Schema、严格 parser、grounding 校验和只读工具注册表保持不变；`builtin-v1` 的已存 Prompt、路由和 owner 已发布快照保持不变。基于同一 freeze 的有限全 Pro 对照，当前 v2 与无配置运行时的三个模型槽位统一固定为 `deepseek-v4-pro`；`FALLBACK` 仍是合同中的预留 profile，没有动态切换。

## 实现边界

- `lib/agent/model.ts` 将模型调用分成 provider/response 阶段和内容/parser 阶段。网络、HTTP、响应 envelope/metadata、grounding 和 tool policy 错误分别保留自己的类别；只有 `empty_output`、`json_decode` 和 `schema_mismatch` 可以进入结构纠正。DeepSeek 数组式 `output` 必须含有效 message/content/output_text；只有有效输出文本为空时才是 `empty_output`。
- 结构纠正沿用原 task、profile、路由模型和 JSON Schema，只在原消息之后追加一条不含原响应或思维内容的安全系统反馈。反馈最多包含错误类别和已校验的 JSON 字段路径；不会自动删字段、改写 `reason` 为 `rationale` 或放宽 parser。
- `lib/agent/graph.ts` 在每次 graph execution 创建 correction budget。相同节点和模型最多纠正一次，单次 run 最多增加两次 provider 调用。预算不存放在共享 `ModelGateway`，并随 graph state 绑定本次执行。
- 每次 provider 尝试只保留 provider-neutral 的节点、task、profile、模型、类别、纠正标志和耗时。成功后的纠正记录 `recovered: true`；第二次仍失败则沿原 FAILED 路径结束。结构化输出已成功但之后 grounding 失败时，保留两次 attempts 的成功解析事实，同时把同一节点最终状态、`recovered` 和类别记为 `failed`/`false`/`grounding_validation`；工具策略阻断同理记为 `tool_policy`，不增加模型调用。
- `lib/agent/prompts.ts` 在 grounded plan 输入中增加本轮动态的 `allowed_evidence_references`：它只取当前 typed evidence 与该来源 registry 声明的交集，只列非空的顶层 `key_fields.*` 和 `metadata.result_status`，不列 null、缺失、嵌套或数组索引路径。grounded schema rules 将此列表声明为唯一可复制的候选集；v2 的 RESPONSE/HANDOFF 业务 Prompt 同步说明该边界。validator 仍负责最终严格校验，grounding 失败不触发重试。
- v2 的 ACTION_DECISION/TOOL_SELECTION 业务 Prompt 进一步固定两条最小语义边界：仅咨询权限申请步骤或材料时先查 `knowledge_search`，不能把知识咨询当作代办；普通工单与事件交叉查询在只覆盖一类来源时继续查询另一类，再生成回复。高风险、授权或明确代办请求仍按既有规则转人工。
- 当前 v2 Prompt 还明确区分“是否有故障”的站点状态核实与已确认事故处置：前者在系统、站点和只读工具齐全时先查 `incident_query`，再依据当前证据与风险决定回复或转人工；状态核实时只填写用户明确的系统和站点标识，`scope` 仅原样填写来源已经确认的精确影响范围，问句中的“大面积”“整体”“范围”等待核实描述必须省略，避免把待核实描述当成严格过滤条件；每个工具按自身声明判断前置条件，目标工具必需标识已确认时立即查询，不因无关站点或范围缺失而 ASK_USER；知识检索的 `system_id` 只原样使用已确认的完整系统标识，未确认时省略；完整对象已得到 `not_found` 且用户说明未登记或没有更多资料时直接说明边界，不循环追问，续轮没有本轮证据时不得引用旧证据。
- SOP02 的确定性探针已确认：原始业务查询在 `system_id: EquipFlow` 或省略 `system_id` 时命中 K002；把“设备台账”等模块名填入 `system_id` 时，注册表的严格相等过滤返回 `not_found`。live 报告按安全合同不保留模型生成的原始参数，因此不能把该次具体错误参数当作已证实事实；新增 Prompt 规则是针对这一已知过滤边界的防御修正，tester 仍应只报告安全的参数类别和结果状态。
- INC01 target report 的安全工具捕获进一步确认：状态问句调用 `incident_query` 时将用户的“大面积故障”作为 `scope`，而 registry 的精确过滤对未确认范围返回 `not_found`；该范围词是待核实语义，不是可直接复制的已确认 `scope`。新增 Prompt 规则只要求省略这类 `scope` 并保留明确的 `system_id/site/site_id`，不放宽 validator、不过滤改写，也不补造事故证据。
- supplemental CORR01 还暴露了 site-only 的结果分类边界：`site` 可能匹配多个系统，不能把多个候选伪装成 `not_found`，也不能任选一条返回；`syntheticIncident` 现在对零、一、多条匹配分别返回 `not_found`、`found`、`insufficient_evidence`，并由工具说明明确该歧义。system-only 等不足以唯一定位的过滤也保留 `insufficient_evidence`，明确的系统+站点仍按精确 AND 过滤返回单条来源。
- `lib/agent/graph.ts` 在 `select_tool` 的 registry 校验后、`execute_tool` 前增加当前上下文参数 guard：`incident_query` 若当前理解已有 `system_id`，必须原样携带；`CONTINUE_CASE` 才能在当前理解缺失时沿用 `importantEntities.system_id`，新请求不会静默继承旧 checkpoint。遗漏或改写转现有 `TOOL_SELECTION_REJECTED`/人工交接，不自动补参、不执行宽查询、不消耗结构纠正预算；guard 失败写入 `select_tool` 的 `tool_policy` 安全记录。
- 同一 guard 也约束 `work_order_query`：`work_order_id` 必须原样出现在当前用户输入、当前 typed evidence 或可信 `CONTINUE_CASE` 上下文中；不能从 `incident_id`、系统、站点或模型单独识别的实体推导，也不使用静态工单白名单。无可信来源时同样在执行前安全拒绝并转人工。
- `lib/server/runtime.ts` 将纠正或失败相关的安全记录写入现有 `runtime_metadata.format_reliability` 字段，避免新增运行时建表或持久化原始响应。D1 仍按现有 schema 保存 run；`MAX_RUN_METADATA_VALUE_LENGTH` 只扩大了有界元数据字符串上限。
- `lib/agent/errors.ts` 接受新增的 grounding/tool-policy 类别并继续只投影 allowlisted trace/diagnostic。未知异常不制造节点或 provider 内容。
- `lib/config/contracts.ts`、`lib/server/config/defaults.ts` 与无配置 `defaultRoutes()` 将当前 v2/运行时的 CHEAP、STRONG、FALLBACK 槽位都固定到 `deepseek-v4-pro`，配置页新 owner 与正常站点读取的 `builtin-v2` 都使用该快照；`LEGACY_BUILTIN_V1_ROUTES` 及已有 owner 发布快照不被重写，仍保留 v1 的 Flash CHEAP/FALLBACK。FALLBACK 仍是预留值，不会被 graph 自动选择；显式传入 `defaultRoutes(modelOverride)` 或 owner route 仍按调用方提供的模型执行。

## 复测合同

独立 tester 应用新鲜隔离 D1 和当前实现，逐场景检查：

1. 首次格式错误后至多产生一次同节点同模型纠正，请求的 task/profile/model/schema 与首请求一致；纠正反馈仅包含安全类别和字段路径。
2. 一个 run 的全部额外 provider 请求不超过 2 次；不同 run 并发时预算互不共享；工具不会因格式纠正而重跑。
3. JSON 内容解码、字段 schema 错误可纠正；网络/HTTP、response metadata、grounding、tool policy 错误只尝试一次并保持原失败/安全 handoff 行为。
4. 首轮失败后纠正成功的 run metadata 明确 `recovered: true`、`correction_count: 1`、模型、类别和每次耗时；第二次失败明确保持 `FAILED` 并保留两次 attempt 记录。
5. 真实 16 场景必须在同一 Prompt hash 和同一配置定义下独立判定，不能把不同 Prompt 或场景批次合并成通过。

grounding 复测时只检查模型是否从输入的 `allowed_evidence_references` 原样复制路径：`work_order_query` 的 not_found 结果通常可引用 `key_fields.result_status`、`key_fields.work_order_id` 和 `metadata.result_status`；`incident_query` 只引用本轮实际返回的非空 `system_id`、`site` 或 `scope`，以及 `result_status`；`knowledge_search` 的 not_found 结果通常只有 `key_fields.result_status` 和 `metadata.result_status`。found 结果按同一规则列出实际非空顶层字段。不要根据 `field_presentations` 追加 null 字段、嵌套路径或数组索引；若仍失败，仅记录 validator 返回的安全 grounding 子类和字段路径，不保存 provider 原文。

## 冻结指纹

当前共享 `builtin-v2` Prompt 与路由冻结（包含本轮 grounding 候选路径及 incident scope 参数约束）为：

```text
lib/server/config/source-prompts.ts  87212e9070b6d1c38056dd513761c2a6128a50cf4500426852dc244284992c39
lib/agent/prompts.ts                 b135334d62d909a136adc965e87f76f3050f7bd8ed0c23700ba217d6e523bf2c
lib/agent/tools.ts                   d9314ed6949e4bbb04dcdd1b7a204407de65128d78aac5690212140e54e87718
canonical builtin-v2 prompt hash    50e98185452245e6f856463d42b25331978be64437af7e58118be1acaec7e4c5
```

```text
builtin-v2 CHEAP       deepseek-v4-pro
builtin-v2 STRONG     deepseek-v4-pro
builtin-v2 FALLBACK   deepseek-v4-pro (reserved, disabled)
builtin-v1 CHEAP      deepseek-v4-flash
builtin-v1 STRONG     deepseek-v4-pro
builtin-v1 FALLBACK   deepseek-v4-flash (reserved, disabled)
```

前一版 `cf7c3eaa...` 指纹只对应候选路径约束加入前的 Prompt，不能与本轮真实场景结果合并判定。

本轮产品文件指纹：

```text
lib/agent/model.ts                   05edcb2dfa03c1ee6dc5112ba4c3b666d3eda18349a6bdec7deed31e8cdf1035
lib/agent/graph.ts                   5504566a7b2e0753d5a0f04d05c579c7f7e51d9b2676c0f68a6a01132e6c49f7
lib/agent/types.ts                   15ad893c5b6d64aee76a97083126ec6693dc39ae81dbc5fcb41dd0b9a2f0433b
lib/agent/errors.ts                  31c348e2d61bc5cba3f4c417e20ca01d6dab169cbc6aeb932e48dfbf796fc428
lib/server/runtime.ts                6f9b9fadb8ed8881fe8550406c0e44f57fb9fae64f600c632acd603cb56bf432
lib/server/persistence/contracts.ts  e537070186cf1d3c16a84fe8dd0281c02ffb0a093ee23f0682624bd59c5b88a1
lib/agent/prompts.ts                 b135334d62d909a136adc965e87f76f3050f7bd8ed0c23700ba217d6e523bf2c
lib/server/config/source-prompts.ts  87212e9070b6d1c38056dd513761c2a6128a50cf4500426852dc244284992c39
lib/config/contracts.ts              4edbb6df7809b65c4160a1d3a83257dbd66d7b3dc709fca040ad421217f2482d
lib/server/config/defaults.ts        df7240d007edbdfb53d76822f025b77fefa2f2a64c1234b675f4128356ec9d5e
tests/independent/runtime-d1-composition.test.ts  9f6672053371362501616e0e169ba6b1198b10479e4aa3e49d10d2ec9dcd5158
tests/runtime/failure-trace.test.ts  ecc154253073176a0f7c1bad1b4af92a22fe8012d1f68bd02a109a2e7dfce492
tests/runtime/tool-context-guard.test.ts  4e632b126acb70f62eec84547699a0c2814d2cc1c01fcbfe52b61f238699c890
tests/config/shared-prompts.test.ts  8de5bac06141433f85d186f989a9743d8c63fc624ba684a21cb903dcff69c791
tests/parity/tools-contract.test.ts  db527324bff710cb39973a10e37517c01284f456bcda31cc0d56b065c593a9a7
tests/scenarios/tools-fixtures.test.ts  d374cbf5c1438d08ce75e27a80abbf02563d2c3cf165aef2a69ec165c1331b96
```

## 本地定向验证

- `npx tsc --noEmit --incremental false` — 通过。
- `npx oxlint lib/agent/model.ts lib/agent/graph.ts lib/agent/types.ts lib/agent/errors.ts lib/server/runtime.ts lib/server/persistence/contracts.ts lib/agent/prompts.ts lib/server/config/source-prompts.ts` — 通过。
- `node --import tsx --test tests/config/shared-prompts.test.ts tests/parity/model-contract.test.ts tests/parity/grounding-contract.test.ts tests/parity/tools-contract.test.ts tests/scenarios/tools-fixtures.test.ts tests/runtime/tool-context-guard.test.ts` — 35/35 通过。
- `node --import tsx --test tests/independent/shared-prompt-flow-format-reliability.test.ts` — 17/17 通过，覆盖普通 Error/TypeError、畸形包络、纠正上限、并发预算、grounding/tool-policy 及 D1 metadata；D1 用例允许 Wrangler 本地监听。
- work-order guard 之前的完整套件记录为 113/115 通过、2 个 opt-in live/model 用例跳过、0 失败；最终 guard 变更后的覆盖以本节 52/52 定向结果和 10/10 provenance 结果为准，本轮未重复完整套件。
- 注入 fetch 的包络检查 — 通过：仅 reasoning、malformed item、未知 item 类型或缺少 message text 均为 `response_metadata`；有效 message 的空 `output_text` 为 `empty_output`。

独立 tester 的有限对照显示，同一 Prompt/schema/tools 下全 Pro 临时 snapshot 的 INC01、INC02、SOP02 均通过（18 次实际 Pro 请求）。样本不足以做科学归因，但已足以支持本版本优先可靠性的固定路由决策；本开发步骤没有发起外部请求。已有报告中的 WO03、INC01、INC02 grounding 失败属于终态证据引用问题，不能按格式错误重试；tester 仍需在新的 Pro 路由与当前 Prompt 指纹下完成一次完整 16 场景验收。

## 本地接续与发布边界

- 共享仓库路径为 `/Users/hongbo/vscode/agent/opsmind-sites`；现有本地开发入口是 `npm run dev`，生产构建/本地 worker 入口仍是 `npm run build` 和 `npm run start`。
- 定向验证沿用 `npx tsc --noEmit --incremental false`、`npx oxlint` 和 `node --import tsx --test ...`；本地 D1 场景需要 Wrangler 的 loopback 权限。仓库已有 `.dev.vars`，`.env*`、`.dev.vars`、`.dev.vars.*` 均由 `.gitignore` 忽略；密钥只在本机环境中使用，不写入本文档、输出或提交。
- Sites/生产发布由 PM 使用原 project 负责；后续账号切换直接复用该仓库和原 project，不重建站点，不在本地开发阶段执行发布。
