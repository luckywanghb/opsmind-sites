# 共享默认 Prompt 集成说明

本次发布把已审计的课程节点语义接入 OpsMind 的七个共享默认 Prompt。新默认版本为 `builtin-v2`，旧的 `builtin-v1` 内容仍可读、可恢复。Prompt 是当前节点的业务指导；运行时的 schema、grounding、安全约束和工具注册表仍由代码固定。

## 版本与范围

- `builtin-v2`：2026-09-08 的共享默认版本，七个 Prompt 使用本次适配内容。
- `builtin-v1`：2026-09-07 的旧内置版本，保留旧七条 Prompt 以及在 `8776326502c6ab9f48db871d1f3e9810cb198653` 发布边界冻结的知识文档和模型路由，用于历史读取和恢复。
- 未配置 owner 的 active 和 draft 基线读取 `builtin-v2`。配置页面直接读取配置 API 返回的默认内容，不需要单独修改前端。
- 本次没有 backfill。发布前 PM 已核对 `config_active`、`config_drafts`、`config_versions` 均为 0 行；上线前仍需再次只读复核。若复核发现已有 owner 配置，应停止发布并交回 PM 处理，不能用普通保存再发布代替迁移。

版本列表会同时呈现两个内置版本。`getVersion`、`getVersionEntry`、`getPublishedVersion` 和 `restore` 都识别 `builtin-v1`，因此旧版本不会因默认版本升级而失去读取或恢复能力。owner 发布的版本仍是独立的不可变快照。

## 来源映射与适配

来源和原文强度以仓库外的审计文档 `/Users/hongbo/vscode/agent/research/node-prompts-source-audit.md` 为准；站点仓库不复制私人课程原文。`SOURCE_TEXT_ADAPTED` 表示存在对应节点的完整来源 Prompt；`SOURCE_STRUCTURE_ADAPTED` 表示来源提供流程、上下文或交接结构，但没有该节点独立的逐字 Prompt，不能冒充原文。

| 当前 ModelTask | 集成模式 | 来源 | 当前合同适配 |
| --- | --- | --- | --- |
| `REQUEST_UNDERSTANDING` | `SOURCE_TEXT_ADAPTED` | 个人飞书《第四节课作业》意图识别 Prompt，revision 21 | 将课程意图体系映射到当前固定意图和实体字段；不带入课程字段或示例 JSON。 |
| `ACTION_DECISION` | `SOURCE_TEXT_ADAPTED` | 个人飞书《第四节课作业》动作决策 Prompt，revision 21 | 保留状态驱动、五类动作、循环和安全边界；当前大写动作枚举及 `action/goal/rationale` 由项目 schema 固定。 |
| `TOOL_SELECTION` | `SOURCE_TEXT_ADAPTED` | 个人飞书《第五节课作业》Tool Calling Prompt V1，revision 18 | 保留信息缺口、前置依赖、已有结果和参数不猜测原则；只允许当前 registry 的四个只读工具及其声明参数。 |
| `TOOL_RESULT_REVIEW` | `SOURCE_STRUCTURE_ADAPTED` | 第四节 Agent Loop 的执行、观察、再判断规则和结果摘要结构 | 只整理 typed result、执行状态和本轮 evidence 的复核边界；来源没有独立复核 Prompt。 |
| `CLARIFICATION` | `SOURCE_TEXT_ADAPTED` | 个人飞书《第五节课作业》反问执行模块 Prompt，revision 18 | 保留最小必要提问、降低用户成本、避免重复、沿排查路径和不提前定因原则；最终输出仍由当前 grounded plan 合同承载。 |
| `RESPONSE_GENERATION` | `SOURCE_STRUCTURE_ADAPTED` | 个人飞书《作业-6》回复上下文与第四节 `REPLY` 规则，revision 12/21 | 整理上下文顺序和证据边界；当前 renderer、evidence 引用和 limitation 规则保持不变。 |
| `HANDOFF_GENERATION` | `SOURCE_STRUCTURE_ADAPTED` | 个人飞书《作业-6》 Handoff Summary 与第四节 `TRANSFER_HUMAN` 规则，revision 12/21 | 整理用户诉求、事实、只读动作、结果和未解决项；来源没有独立交接模型 Prompt。 |

四个完整原文来源只作为语义基线，三个结构性来源明确标记为整理结果。实现没有复制来源文档正文，也没有把来源的旧输出字段写入当前 Prompt。

为适配当前运行时合同，本次版本另外加入了 JSON schema 实例格式、严格键名、跨来源证据完整性、无结果终态和权限查询顺序等规则。这些是当前 OpsMind 的适配约束，不是个人来源文档的逐字原文；来源强度仍按上表的 `SOURCE_TEXT_ADAPTED` 与 `SOURCE_STRUCTURE_ADAPTED` 标记。

当前 `incident_query` 的输入描述还明确了参数语义：`scope` 只接受来源
已经确认的精确服务或子系统范围，故障程度、症状和待核实影响不能作为
范围过滤；系统和站点足够定位时省略未知 `scope`。注册表继续做严格精确
匹配，system/site/scope 过滤得到多个系统候选时返回 `insufficient_evidence`，
工具说明不会放宽结果或替代来源证据；graph 在调用前还会拒绝遗漏或改写当前
已确认的 incident `system_id`，仅续案允许沿用已确认 checkpoint 系统。

## 兼容边界

当前七条 Prompt 只引用这些已经存在的运行时事实：当前输入和必要近期对话、固定 ModelTask、当前任务状态、本轮 typed result、current-run evidence、grounded response plan、当前 graph 状态和当前工具 registry。它们不改变 parser、graph、model route、tool policy 或 renderer。

课程材料中的 `intent/confidence/reason`、小写 `search`、`required_parameters`、`WORKFLOW_QUERY`、`workflow_id` 等属于旧课程合同，未写入新默认 Prompt。当前工具名只保留 `work_order_query`、`permission_query`、`incident_query`、`knowledge_search`；缺少参数时交回上游请求用户，不能猜测或伪造工具。

当前 base system 的只读限制、来源绑定、证据引用、禁止未经验证的根因或处理结果等约束优先级更高。新 Prompt 不能让模型声称已关闭工单、已授予权限、已修改系统或已恢复故障。

## 字符数与运行时路径

以下是 `source-prompts.ts` 中七条 `string.length` 的字符数，包含中文、标点和空格；当前冻结内容总计 **4947** 字符。Prompt 适配规则更新后，以 `SHARED_PROMPT_CHAR_COUNTS` 的运行时结果为准。

| ModelTask | 字符数 |
| --- | ---: |
| `REQUEST_UNDERSTANDING` | 196 |
| `ACTION_DECISION` | 2025 |
| `TOOL_SELECTION` | 1436 |
| `TOOL_RESULT_REVIEW` | 204 |
| `CLARIFICATION` | 377 |
| `RESPONSE_GENERATION` | 357 |
| `HANDOFF_GENERATION` | 352 |

`builtinSnapshot()` 读取 `DEFAULT_CONFIG_PROMPTS`，并由配置 repository 为未配置 owner 提供 active/draft。运行时接收同一 snapshot，再由对应 ModelTask 的 Prompt 组装逻辑合并到固定 base system；每个节点因此都会读取对应共享业务 Prompt。API 页面读取同一默认 snapshot，不需要另写前端默认值。

## 验证

本次实现应至少通过：

- 默认版本和七任务键/映射的定向测试；
- repository 的 `builtin-v1` 读取、版本列表和 restore 兼容测试；
- 相关 TypeScript 检查和 lint。

真实 Luna 流程场景、16 个目录案例和 AstraLow 最终确认由后续测试 agent 执行。本文件记录配置集成和合同适配，不把受控 provider 或 HTTP 200 当作真实流程通过证据。
