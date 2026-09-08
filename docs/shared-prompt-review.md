# 共享 Prompt 独立审查（静态阶段）

审查日期：2026-09-08。角色：用户指定 Astra / Low Reviewer；本文记录任务分配，不作为底层模型身份鉴证。

当前结论：允许进入已获授权的真实测试；尚不能最终验收或发布。真实 16 场景结果未审阅，不能以构建、离线检查或 HTTP 200 替代。

## 已核验

- 只读审查 `defaults.ts`、`source-prompts.ts`、`repository.ts`、配置测试和独立 live harness；基线为 `8776326502c6ab9f48db871d1f3e9810cb198653`。遵循 AGENTS.md；Sites 归 PM 所有，本角色未调用 Sites、浏览器或 provider，未操作生产数据库或密钥。
- 来源审计中的四个完整 Prompt 已转为当前合同的语义指导；三个没有独立完整 Prompt 的节点明确标记结构整理。核心意图区分、状态决策、最小必要信息、查询依赖、避免重复、证据边界和人工交接规则保留。课程输出字段和工具没有混入当前合同。循环次数及输出 schema 仍由现有运行时控制。
- 以 Node/TypeScript 在内存中执行旧 HEAD 的 defaults，和当前 `builtinSnapshot('builtin-v1')` 对全部 JSON 字段执行 deepEqual：通过。知识和路由依赖文件相对基线无 diff。这是完整内容比较，包括全部 Prompt、知识、路由和元数据，不仅比较版本号。
- 未配置 owner 的 repository active 与 draft 基线来自 `builtinSnapshot()`，即 v2。配置页面读取 API draft；正式 chat route 调用 owner 的 getActiveSnapshot 后传入 runtime，节点把对应任务 Prompt 合入 system。共享默认路径闭合。
- v1 的 getVersionEntry/getPublishedVersion/restore 仍可用；restore 走现有不可变发布快照流程。此次没有修改既有 run/history 数据，也没有新增业务写工具或伪造 provider fallback。
- 配置实验的导航与反馈入口保持隐藏，本次没有前端修改。
- Live harness 包含 16 例定义、两段续聊、真实 gateway、隔离 D1 全量迁移、终态/工具/证据/owner/version/七节点 Prompt 注入检查，超出仅 HTTP 200 的验收。

## 需在最终验收前闭合

1. **P2，harness 的证据关联断言偏弱。** `tests/independent/shared-prompt-flow-live.test.ts` 的 `observationPass` 分别验证 result_status 和对象 predicate；CORR01/CORR02 的对象 predicate 又使用 OR。两来源查询可能只返回一项正确对象就通过。应逐工具将来源、状态、对象绑定到同一条 evidence，并要求双来源分别满足；或独立 tester 在脱敏报告中逐项人工核验并记录。
2. **P2，harness overallPass 没有纳入 schema 检查。** `main` 的 summary 汇总仅含 preflight、全案例和 Prompt coverage；`malformedBodies`、`schemaViolations` 另行记录。最终验收必须显式要求请求 schema 检查通过，不能只读 overallPass。
3. **待真实确认的 Prompt 歧义，不作为已复现缺陷。** `source-prompts.ts` 的 ACTION_DECISION 将“权限申请”直接列入 TRANSFER_HUMAN，可能把“如何申请”的知识咨询也转人工。需重点查看 SOP02、CORR02 的终态、知识来源和最终回答；若失败，应区分知识咨询与代用户实际申请。

上述测试断言问题不妨碍开始真实测试，但不能被忽略后直接依据单一通过标志发布。修复由开发/测试负责人完成，本 Reviewer 未改产品或测试代码。

发布仍需 PM 再次只读确认 config_active/config_drafts/config_versions 三表为 0 行；如出现配置，先处理正式迁移，不能用普通 saveDraft→publish 代替。此项依赖 PM 的生产证据，本角色没有自行查询。

## 修复冻结后的更新审查

**当前最终判定：不能确认完成，暂不发布。** 本节更新前文的阶段状态。PM 已暂停重复测试，正在等待是否引入“同模型最多一次结构纠正”的产品选择；本角色没有自行作出该选择，也未发起 provider 请求。

本次只读核验的冻结文件 SHA-256：

- `lib/server/config/source-prompts.ts`：`6061aaf76c3014a096fc1e1826e1963ad3dad4cd9dfc1f1fef8bdb515c45b503`
- `lib/agent/prompts.ts`：`21203cd92524c006fe60320169203eac4c82e97af0046098756ae6e1143ffc93`

### 修复内容与合同边界

权限申请的知识咨询和代用户实际申请现已明确区分；多来源查询要求分别取得证据；not_found 不再自动成为重复追问理由。原有两个 P2 harness 缺口已在代码中闭合：状态与对象绑定同一 evidence，CORR 场景逐来源要求证据；请求 malformedBodies/schemaViolations 纳入 providerContractPassed 和 overallPass。

新增固定 Prompt 明确要求返回 JSON 实例而不是 schema，限制 action/goal/rationale 以及 grounded plan 字段。共享业务 Prompt 的 ACTION_DECISION、CLARIFICATION 也重复了这些固定合同规则；这是明显的重复耦合，超出纯业务指导。当前字段与固定合同一致，未见直接 schema 冲突，故不能断言这是结构输出失败的原因；但不应继续把每次模型失误转成共享业务 Prompt 的新增合同副本。合同应以固定 prompts/schema/parser 为权威，后续改动需同步或减少重复。

再次执行旧 HEAD 与当前 v1 全字段 JSON deepEqual：通过。v1 内容、只读工具和 grounding 校验未被此次修复放宽；固定 Prompt 改动会影响所有配置版本的执行行为，所以“v1 内容保留”不等于历史模型行为逐字复现。未引入业务写工具、假成功或静默 fallback。

### 当前缺陷与证据

- **P1：真实流程仍失败，阻断验收。** `/private/tmp/opsmind-shared-prompt-flow-live.retest-e-perm01-corr01-corr02.json` 为 3 例、0 通过、3 失败、overallPass=false。22 次 provider HTTP 200 不能改变此结论。PERM01 在 `generate_response / RESPONSE_GENERATION` 失败；CORR01 与 CORR02 在工具查询后 `decide_action / ACTION_DECISION` 失败，错误均为 MODEL_STRUCTURED_OUTPUT_INVALID。诊断记录含 ActionDecision 的 response_json_decode 与 response_body_unreadable，但这不足以把三例统一归因为同一种模型 JSON 错误；body_unreadable 也不能单独证明模型输出内容非法。
- **P2：跨来源补齐规则与及时转人工存在优先级冲突。** `lib/agent/prompts.ts:143` 要求补齐来源后才可 risk-based TRANSFER_HUMAN；`source-prompts.ts:29` 同样要求两来源都返回后才能按风险转人工。这与同条 Prompt 后部及既有风险规则的重大风险尽早转人工相冲突。应明确高风险、无可用工具或无法安全判断时可优先转人工，不能将查询完整性设为转人工的硬前置。本例尚未复现危险写入，问题是风险路由可能延迟或无法终结。
- 当前仅覆盖三例与五节点，不能用其他修复版本的成功批次拼成最终 16 例验收。报告的 providerContractPassed 只证明请求合同检查通过，不代表响应或全流程通过。

### 剩余工作

1. PM 收到产品选择后，由指定开发者实现获准的结构纠正策略或其他明确修复；不能以无限重试、伪造 JSON 或静默换模型消除失败。
2. 解决跨来源查询与风险转人工的规则优先级，并保持 grounding 与只读限制。
3. 重新 freeze，绑定 source 与固定 base Prompt 两个内容 hash；同一冻结实现完成全部 16 场景及续聊、七节点覆盖、逐来源证据和响应合同核验。新增纠正路径如获准，需单独验证次数边界、失败终态与可观测性。
4. 独立 tester 更新结果后，Reviewer 再验收；PM 发布前再查配置三表，若出现存量配置先处理正式迁移。

本节没有宣布真实测试通过，没有授权发布，也没有更改产品代码。

## 风险优先级最小修复复核

**P2 代码层面闭合；总体仍未完整验收，暂不发布。** 只读核对 `lib/agent/prompts.ts:143` 与 `lib/server/config/source-prompts.ts:30`：补齐跨来源证据现在限定为普通、安全可查询且相关工具可用的请求；高风险、写入、授权审批、超能力或所需工具不可用时明确立即 TRANSFER_HUMAN，不再为凑齐证据继续查询。`tests/config/shared-prompts.test.ts:81` 增加对应规则断言。此结论是静态合同复核，不等于真实行为已经通过。

最终复核冻结指纹：

- source 文件 SHA-256：`69e6a1f6a19e43bbfbe32b07193f2e8fd99ed71430331d8b3e4990f84c060971`
- 固定 base Prompt 文件 SHA-256：`c0c87abc33a74580cb3536055d8ef3124f0adc5e40d0e5b38cd83417fd0c77d1`
- 按 harness 同一算法计算的七 Prompt canonical hash：`cf7c3eaa3453a2b40c9c6f757c8803a4dd0219a80cd6f199d40eea83083bf8b6`

PM 报告开发的 4 项 shared、3 项 parity、TypeScript、lint 和 diff 检查通过；本角色只读核验修复文本和指纹，没有重复运行外部测试。格式检查问题未作为本轮范围扩改。

`docs/shared-prompt-implementation.md:42` 的冻结总字符数已漂移：当前实际为 **2808**，ACTION_DECISION 为 **1307**；该文档仍写 2724 / 1223，需负责人同步。本角色未修改其余文档。

最终全 16 场景尚无当前冻结版本通过证据；此前 E 批次 0/3 不能因本次静态修复被改写为通过。继续等待用户对最多一次结构纠正的产品选择，随后按获准范围开发、冻结并完成独立全量真实测试，再作最终验收。
