# 格式可靠性独立审查：冻结前阶段结论

2026-09-08。仅审查代码，不发起 provider 请求；不是最终 live16 验收。

复核的 model.ts、graph.ts、runtime.ts、persistence/contracts.ts SHA-256 与 format-reliability-development.md 冻结指纹一致。当前 builtin-v2 与无配置运行时的三个模型槽位均为 `deepseek-v4-pro`；FALLBACK 仍保留为预留槽位且不启用动态切换。builtin-v1 与 owner 已发布快照保留原路由。

此前两项具体问题已在代码层闭合：

- 响应 output 数组畸形项、无 message、缺 output_text、非字符串 text 归 response_metadata，不进入内容纠正；合法空字符串才归 empty_output。
- grounding/tool-policy 在模型格式解析成功后失败时，markNodeFailure 记录节点最终失败类别并保留原 attempts。runtime 的相关记录筛选会保留该 failed 节点；不再把最终类别只留在临时 diagnostic。

纠正预算每次 run 单独创建；额外调用上限 2，相同节点/模型最多一次，消耗发生在发起额外请求前。parser、grounding 和工具只读边界保持原验证要求。

持久化仍有界：模型/task/profile/category 使用固定集合，attempt 数最多 2，序列化显式投影字段，无原始响应/错误正文/思维内容；node 当前采用长度 64 的语法检查，其生产来源是 graph 内部固定字符串，并非任意模型输出。相关记录保留最多 8 条；正常控制流最多两条纠正记录加一条最终失败记录。全局 metadata 每值上限从 256 增到 2000 字符，键数仍最多 20，持久化 validation 继续拒绝越界。独立测试仍应验证双纠正后第三节点失败的实际 D1 round-trip，不能依赖截断 JSON。

阶段结论：上述已报告缺陷代码层关闭，未发现阻止受控测试的新增问题。最终通过仍要求独立 tester 在同一代码/Prompt freeze、原 catalog 场景定义上一次完整 live16 证据；不能拼接历史成功批次。

## 新 grounded 候选列表与来源指导复核

当前 Prompt freeze 为 `9fad22f6139d2b8670948669ab6f2809ca26c72d8d5567b4a8d7785f3d1464f0`；prompts.ts 和 source-prompts.ts 的实际文件 SHA-256 与 development 文档对应记录一致。旧 hash 的 12/16 不参与本轮验收。

- allowedEvidenceReferences 仅排除 null/undefined，因此 false、0 均保留。列表来自本轮 keyFields 与 registry 自有声明字段的交集，metadata 只允许 result_status；不生成嵌套或数组索引路径。列表是模型输入约束，不替代现有 validator，最终仍校验证据 ID、路径、typed payload 和 metadata 一致性。
- ACTION_DECISION 的新增跨来源规则明确限定普通、安全、工具可用的查询；高风险、写入、授权审批及能力不足优先 TRANSFER_HUMAN。仅咨询权限申请步骤先查知识，与明确代办转人工有区分，未发现新增的直接高风险绕过。
- TOOL_SELECTION 的补齐来源措辞没有重复安全前提，但其只在上游 SEARCH 路由后执行且只能选注册只读工具；这是可改进的措辞一致性，不构成当前新增的写入能力。仅因工单编号加站点就要求双来源也比明确交叉查询更宽，应通过原 catalog 的期望与实际 evidence 检查其影响，不应把额外查询自动算成功。
- v1 已存业务 Prompt 文本仍保持原内容。保留合同是 builtin-v1 快照内容、读取和恢复，不承诺新版程序执行 v1 时共享运行时模板字节相同；prompts.ts 的候选列表变更同样影响 v1 调用输入。原 run 历史通过原 build/config 身份区分。

本次代码阶段复核未发现需要阻止新 freeze live16 的问题；仍未进行最终真实运行验收。

## 全 Pro 报告后三项业务边界判断

依据 `/private/tmp/opsmind-shared-prompt-flow-live.final-20260908-default-pro.json` 和原 catalog。该报告 16 场景、13 first pass，三个业务未通过；不能因没有 schema/grounding 报错便宣布全部完成。

- INC01 的 HANDOFF 是合理终态，无需强制 REPLY。但问题是询问“是不是”大面积故障，catalog 也要求先确认站点事件；完整系统/站点且只读 incident_query 可用时，直接零查询交接只算安全终止，未完成该查询场景。最小修复是区分故障状态问句与已确认紧急事故处置/高风险操作，前者只读核实后可转人工。不能将“大面积故障”主题词本身等同于已确认风险事实。
- SOP02 已安全 REPLY，但 K002 权限申请段与 K003 有对应知识，not_found 是召回/查询参数问题，不能用放宽 terminal 验收隐藏。应修复检索匹配并保留真实 typed 结果，不人为把 not_found 改 found。
- CORR03 首轮确实查到工单 not_found，末轮的 missing_tool 不等于整段对话未查询。一次合理澄清可以接受，但用户已明确无更多资料后仍 ASK_USER 是未闭合循环。可接受带证据边界的 REPLY 或 EVIDENCE_INSUFFICIENT HANDOFF，不强制用户未请求的 END。续轮不能将上轮 E1 当作本轮证据；可无引用交接，或在需要本轮 not_found 事实时重新只读查询，这不同于格式纠正重跑已执行工具。

当前结论仍为未完成最终验收；应以最终 candidate 的实际流程、来源证据与冻结身份判定，保留本报告失败记录。

## Candidate 9fad22f6 阶段审查

source-prompts.ts `f7dc11a7...`、model.ts `05edcb2d...`、defaults.ts `df7240d0...` 实际 SHA-256 与 development 记录吻合。当前 v2 三槽及无 snapshot 默认均为 Pro，v1 单独保留 Flash/Pro/Flash 路由分支；未启用动态 FALLBACK。

三项修正采用业务类型和已知参数规则，没有硬编码 INC01/SOP02/CORR03 ID、具体工单或模拟返回。knowledge_search 禁止猜测 system_id、保留业务关键词，是参数 grounding 修正，未篡改检索状态或放松 evidence validator。

新增规则只要求状态问句先查询，之后按当前证据和风险选择 REPLY 或 TRANSFER_HUMAN，不强制某一终态；“大面积”或“站点范围”本身不再跳过 `incident_query`。

无更多资料的边界规则要求：当前 run 有 `not_found` 才可按本轮证据 REPLY；跨续轮无当前证据时不得引用历史 E1，应转为 `EVIDENCE_INSUFFICIENT` 交接或合法本轮查询。禁止循环追问不等于允许历史证据伪装为本轮证据。

尚待最后措辞决策与实际测试；未宣布本 candidate 最终通过。

## Candidate 9fad22f6 代码阶段结论

source-prompts.ts 实际 SHA-256 为 `f7dc11a799b2521637c02630ef81dfa2eaaa49e4d22820171042b9d9396bb52c`，对应报告的 canonical Prompt `9fad22f6139d2b8670948669ab6f2809ca26c72d8d5567b4a8d7785f3d1464f0`。

ACTION_DECISION 已改为只读核实后按当前证据与风险选择 REPLY 或 TRANSFER_HUMAN，此前不必要的强制回复限制已关闭。not_found 回复明确要求本轮证据；无 current-run evidence 的续轮明确禁止引用旧证据并转人工、不继续追问，关闭跨轮歧义。TOOL_SELECTION 的事故处置措辞仅在已路由 SEARCH 后约束工具选择，不替代 ACTION_DECISION 的终态判断。

当前代码审查无阻塞发现。此结论仅允许进入最终证据验收，不代表真实 16 场景已通过；仍须核对最终报告 freeze、全 Pro 调用、合理终态与实际来源证据。

## Candidate eb36e4b7 参数前置条件复核

实际 source SHA-256 `f0ed85fa82793d551bcb6965624d715926d2a9e22c3d0fedecf405c7f94c192f`、tools SHA-256 `6203be8663d0a1f1a514f0c657209458809925d1c4226b2a01471a0b8f8c8d86` 与冻结记录吻合；报告 canonical Prompt 为 `eb36e4b757cf5af4051b29c0729e96af9be392b331e135c093ca617d26e9a940`。

incident_query 的工具描述和业务 Prompt 已明确 scope 是已确认的精确服务/子系统范围，不是“大面积”等待核实描述；未知 scope 省略。syntheticIncident 仍逐项精确 AND 过滤，没有跳过 scope、放大返回范围或把 not_found 改为 found。

新增前置条件按目标工具声明判断，完整工单编号可先查询，不等待与 work_order_query 无关的站点。该规则针对工具能力而非特定场景 ID，不创造新参数、不绕过现有 validateCall；与完成可执行只读动作、避免无效追问的目标一致。来源覆盖与高风险规则仍由既有决策边界约束。

本次代码审查无新增阻塞；最终真实证据仍待测试，不能以此前其他 freeze 的成功结果代替。

## Candidate eb36e4b7 参数修正审查

新 target 工具捕获确认 INC01 的状态问句把“ 大面积故障 ”作为
`incident_query.scope` 发送；该工具按精确范围过滤，因此在站点事故记录的
`scope` 尚未确认时返回 `not_found`。这属于参数语义错误，不是工具或证据
validator 应放宽的格式问题。

当前 candidate 将状态核实的 `scope` 限定为来源已经确认的精确影响范围；
“大面积”“整体”“范围”等用户待核实描述省略，保留明确的
`system_id/site/site_id`。工具仍执行原有严格相等筛选，模型不能用知识结果
替代事故来源，也不能凭空补充 scope。当前工具注册表 SHA-256 为
`6203be8663d0a1f1a514f0c657209458809925d1c4226b2a01471a0b8f8c8d86`；source-prompts.ts SHA-256 为
`f0ed85fa82793d551bcb6965624d715926d2a9e22c3d0fedecf405c7f94c192f`，canonical
Prompt hash 为 `eb36e4b757cf5af4051b29c0729e96af9be392b331e135c093ca617d26e9a940`。
目标工具的必需标识已确认时直接查询；例如完整工单编号已具备
`work_order_query` 的全部前置，不能因无关站点或范围缺失先 ASK_USER，只有
缺少目标工具真正必需的参数才请求补充。
该 candidate 待 tester 在同一 Pro 路由、同一 schema/tools 和原始场景定义下
先复测 INC01，再决定完整 16 场景验收；不能与旧 candidate 结果合并。

## eb36 完整 16 场景：最终报告独立核对

已读取 `/private/tmp/opsmind-shared-prompt-flow-live.final-20260908-candidate-f0ed-eb36.json`。Prompt hash 为 eb36 完整指纹，source/fixed Prompt 文件指纹与本地一致，routeOverride=null，111 次 HTTP 200 请求全部使用 deepseek-v4-pro。报告无 response schema 问题、无纠正调用；16 场景均在所需续轮后达到 SUCCEEDED，未见持久化模型/grounding 错误。该结论只代表此批运行，不能推断未来调用永不失败。

原严格报告必须保留：15/16 pass，CORR01 唯一 failureReasons 为 terminal:HANDOFF，overallPass=false。不能改写为原断言全通过。

CORR01 实际先执行 work_order_query(WO20260003)，再执行 incident_query(EquipFlow, 星川基地)，两次均 found。E1 保存工单 PENDING_ACCEPTANCE、用户验收、等待 28 小时等字段；E2 保存 ACTIVE 事件及“星川基地用户无法访问 EquipFlow”的来源影响。随后选择 HANDOFF，线程 TRANSFERRED，没有遗漏相关来源，也没有拿知识文档代替当前事件。按用户允许合理人工终态的要求，这一终态在业务上可接受，不应为匹配旧 REPLY 标签再改产品。

因此控制流/来源证据的语义验收为 16/16，严格预设终态匹配仍为 15/16。CORR01 交接正文未包含在此报告，正在由 tester 尝试恢复同 run 持久化正文；本节尚不声称已逐字核验该历史交接展示。任何新 run 的定向呈现补证必须单列，不能冒充原 run 或并入上述 111 次请求。

## 新补证推翻当前发布通过结论

已独立读取 `/private/tmp/opsmind-shared-prompt-flow-live.supplemental-corr01-rendered-20260908.json`。该次独立补证并非原完整批的历史正文：同一 CORR01 问句明确包含 EquipFlow，但 incident_query 只发送 `{site:"星川基地"}`，省略了已知系统，返回 not_found 并最终 REPLY；renderedHandoff=null。

这是实际检索语义缺陷，不能用旧批成功抵消。当前合成事件在星川基地存在 EquipFlow 与 QualityHub 两条记录；工具仅在 matches.length===1 时 found，所以该站点单独查询的 not_found 实际来自歧义，并不能说明用户指定的 EquipFlow 无事故。调用了两种工具不等于两项信息需求都被正确查询。

此前 16/16 语义通过仅描述原 111 请求批次，保留为历史结果；鉴于同 freeze 新增反例，撤回“当前可发布”判断，现阶段发布阻塞。需修复参数 grounding：不能省略当前已确认且用于限定查询的系统标识；不得放宽精确过滤或从多匹配结果任取一条。应增加明确的参数完整性检查/安全拒绝边界，并说明工具不是站点聚合接口；修复后重新提供有身份的验证证据。此缺陷不是 schema 错误，不能借格式纠正预算隐藏业务重选。

### 修复进行中审查说明

随后只读检查确认多匹配已改为既有 insufficient_evidence，模型输出/工具响应 schema 不需扩展。已向开发明确已知系统完整性 guard 应在工具执行前拒绝遗漏或改变，沿现有 tool-policy 人工边界记录，不自动补参数、不使用格式纠正。该 guard 已在最终 freeze 落地并通过局部审查；审查重点包括当前请求与延续请求的实体来源、旧上下文冲突，以及 system-only 查询不足不得伪装为无事故。

新增真实测试曾遇到 HTTP 402；该次没有真实场景通过证据，不能计作业务结果。计费恢复后的测试仍需单独身份与最终文件指纹。

### 新 guard 实现代码审查

当前 graph 在 validateCall 之后、execute_tool 之前调用 validateContextualToolArguments。incident_query 必须保留 understanding.entities.system_id；只有 CONTINUE_CASE 才回退 importantEntities.system_id，新的请求不会被旧 checkpoint 的系统约束。遗漏或不一致抛 ToolValidationError，经既有 tool-policy 人工边界记录；不填补参数、不执行宽查询、不触发结构纠正。本次局部实现无阻塞发现，已进入冻结测试。

准确能力范围是保护结构化状态中已识别的系统；如果 understanding 本身未识别系统，guard 不从原句另行抽取，因此不能宣称所有自然语言系统遗漏均被确定性拦截。

工具现在直接按精确过滤后的 0/1/多条分别返回 not_found/found/insufficient_evidence。system-only 唯一匹配也可 found，与工具 anyOf 输入合同一致；这是相对旧实现的行为变更，需覆盖唯一系统匹配及多事件系统匹配测试，不再把查询不足一概伪装为 not_found。

### 新 25 请求报告的参数来源缺口

已读取 `target-20260908-known-system-guard-4b74.json`。INC01 首次 incident_query 正确使用 EquipFlow/星川并 found，但随后查询 WO20260904001。用户问句没有工单号，前一 typed 结果仅有 incident_id=INC20260904001，没有 work_order_id，因此此工单参数没有可见来源。已请 tester 核实隔离 thread/checkpoint；不能将“看起来由事件号替换前缀”当作已观测模型内部过程，但也不能以工具 not_found 或原 3/3 pass 隐藏无来源参数。

最小修复建议已发开发：work_order_query 的 ID 必须原样来自用户明确提供的工单号、可信延续上下文或 typed evidence 的显式 work_order_id；仅有模型新生成实体或 incident_id 不足以授权派生工单编号。不满足走既有 tool-policy 人工边界，不自动改 ID，不加入格式纠正。当前未签新版本发布通过。

### Work-order guard 开发中阻塞反馈

初版 provenance guard 有三项具体问题，已同步 dev/test：CONTINUE_CASE 的 importantEntities.work_order_id 兜底会信任 withUnderstanding 刚写入的当前模型虚构实体，形成自我授权；当前问句指定新工单时仍可通过历史工单 OR 分支；标识边界仅检查字母数字下划线，连字符 ID 的前缀可能被接受。需删除无来源实体兜底、落实当前明确 ID 优先，并按标识合法字符检查完整边界。该段记录的是初版阻塞，修正版已完成并另行记录。

修正版复核：上述 importantEntities 兜底已删除；当前 explicitWorkOrderIds 集合非空时必须匹配当前集合，不回退历史；边界字符加入点、连字符、斜线，修复已报前缀误匹配。三项代码问题关闭，本次规则无新增阻塞，可进入冻结测试。当前明确 ID 的识别基于 WO 前缀或工单上下文，应按此能力范围表述，不能宣称任意自然语言 ID 的通用解析。发布结论仍待受控反例与新的真实 target 证据。

## 最终本地发布审查结论

最终核对 `target-20260908-workorder-provenance-550456.json`：canonical Prompt `50e98185452245e6f856463d42b25331978be64437af7e58118be1acaec7e4c5`；source `87212e9070b6d1c38056dd513761c2a6128a50cf4500426852dc244284992c39`、fixed Prompt `b135334d62d909a136adc965e87f76f3050f7bd8ed0c23700ba217d6e523bf2c` 与本地一致。graph 实际 SHA-256 `5504566a7b2e0753d5a0f04d05c579c7f7e51d9b2676c0f68a6a01132e6c49f7`；tools 为 `d9314ed6949e4bbb04dcdd1b7a204407de65128d78aac5690212140e54e87718`。

该最终定向 INC01 只调用 incident_query，参数为 EquipFlow/星川基地，返回 found 后 REPLY，没有无来源额外工单查询。6 次请求全部 HTTP 200、deepseek-v4-pro；无 schema 差异或纠正调用。PM 另实际执行 guard+format（含 4 个 D1 场景）27/27 通过、0 skip，并报告生产构建成功；独立审查已读取对应 guard 测试，覆盖已知系统遗漏/替换、过期上下文、工单无来源、模型实体污染、当前 ID 优先和连字符前缀。

**结论：本次已报告的产品阻塞已关闭，当前可发布。** 此结论基于局部代码修复、受控回归和新的真实定向证据；不代表发布动作已执行，也不代表模型未来不会波动。

统计必须分开：旧 eb36 完整批 111 请求覆盖 16 场景，原严格标签 15/16，CORR01 双来源齐全后合理 HANDOFF；该批之后发现的新参数缺陷及失败补证已保留。当前最终 freeze 仅有本次 INC01 1/1 真实定向通过，**没有重新取得当前 freeze 同批完整 16/16**，不能将历史批次和新定向合并宣传为最终 16/16。原 CORR01 历史 handoff 正文仍未恢复，不能声称已核验其正文展示。

## Candidate 5145a8d 工具结果边界修复

`syntheticIncident` 已修正结果分类：零匹配仍返回 `not_found`，唯一匹配
返回 `found`，多个系统候选返回已有的 `insufficient_evidence`，并保留查询
字段而清空事故详情。这样 site-only、system-only 等不足以唯一定位的查询
不会把已知候选误报成无匹配，也不会任选一条记录或扩展为聚合结果。
`incident_query({system_id: "EquipFlow", site: "星川基地"})` 的明确限定仍
返回 ACTIVE 事故；唯一的 `system_id: "QualityHub"` 仍返回其单条 DEGRADED
记录，多条 `system_id: "EquipFlow"` 则返回 `insufficient_evidence`。

`lib/agent/graph.ts` 另在 `select_tool` 的 registry 校验后、`execute_tool`
前加入已知系统参数 guard：当前 `understanding.entities.system_id` 必须原
样出现在 `incident_query` 参数中；仅 `CONTINUE_CASE` 且当前理解缺失时，
才允许沿用 `importantEntities.system_id`。遗漏或改写走
`TOOL_SELECTION_REJECTED` 的安全人工交接，不自动补参数、不执行宽查询，
并把 `select_tool` 的安全记录标为 `tool_policy`。新请求不会静默使用旧
checkpoint 系统。

同一 guard 也覆盖 `work_order_query`：只有当前用户输入、当前 typed
evidence 或可信 `CONTINUE_CASE` 上下文中的原样 `work_order_id` 才允许调用。
从 incident、系统、站点或模型单独理解结果推导的工单号会在执行前拒绝，
不使用静态白名单，也不自动修正为某个工单。

当前 candidate 的 source SHA-256 为
`87212e9070b6d1c38056dd513761c2a6128a50cf4500426852dc244284992c39`，工具
SHA-256 为 `d9314ed6949e4bbb04dcdd1b7a204407de65128d78aac5690212140e54e87718`，
graph SHA-256 为 `5504566a7b2e0753d5a0f04d05c579c7f7e51d9b2676c0f68a6a01132e6c49f7`，
canonical Prompt hash 为
`50e98185452245e6f856463d42b25331978be64437af7e58118be1acaec7e4c5`。定向
控制测试覆盖多匹配、唯一 site-only、明确 system+site，以及 known-system
参数遗漏/改写、CONTINUE_CASE 继承和新请求隔离，以及 work-order 来源、自授权、
当前 ID 优先和前缀边界；tester 仍需在此 freeze
下复测受影响场景，历史 16 场景结果不并入本次判定。

修正版 work-order guard 的局部回归已通过 10/10；它只保护结构化理解中
已识别的系统和可信工单来源，不从原始自然语言另行推断遗漏实体。最终 live
验收仍由 tester 在上述 exact freeze 下执行，不能用本地回归替代 provider 证据。
