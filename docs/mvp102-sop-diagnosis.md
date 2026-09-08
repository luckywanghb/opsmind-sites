# MVP1.0.2 SOP live 选择诊断与最小修复

日期：2026-09-08  
冻结提交：`0b90c678aaf193c5e903934170ba5253bc35139e`  
诊断副本：`/tmp/opsmind-sites-mvp102-freeze`

## 结论

这次 SOP 样例的 `TOOL_SELECTION_REJECTED` 可以由冻结代码精确定位到“模型看不到工具输入合同”。`knowledge_search` 的选择提示只暴露了返回字段，返回字段没有必填的 `query`；同时选择输出 schema 把 `arguments` 定义成可含任意键的有限对象。模型可以返回 JSON，但它给出的工具参数不一定满足注册工具的请求校验，随后被安全转人工。

这不是知识文档检索器返回错误，也不是 grounding 放行了无证据答案。报告中该运行没有 evidence，图的 fail-closed 行为是正确的。冻结 trace 没有保留验证异常的具体字段，因此不能诚实地断言 provider 当次究竟使用了哪个错误键或工具名；可以确认的是，错误发生在 `registry.validateCall`，而不是 provider JSON 解析或知识检索执行。

## 证据链

独立验收报告记录了 66/66 自动化测试通过；真实 DeepSeek SOP 样例在选择工具阶段得到 `TOOL_SELECTION_REJECTED`、`TRANSFERRED` 和零 evidence。报告没有再次重试该样例，因此这里不把一次 provider 输出写成稳定概率结论。

冻结代码的调用链如下：

1. `lib/agent/prompts.ts:148-167` 只把 `registry.describe()` 放入 `available_tools`，并说参数要匹配请求字段，但没有列出各工具的请求字段。
2. 冻结版 `lib/agent/tools.ts:1037-1045` 的 `describe()` 只返回 `spec.fields`。这些是 grounding/响应展示字段，不是请求 schema。
3. 对 `knowledge_search`，可见字段是 `result_status`、`document_id`、`chunk_id`、`title`、`section`、`system_id`、`document_type`、`version`、`updated_at` 和 `excerpt`；必填输入 `query` 不在其中。查询请求实际只允许 `query`，以及可选的 `system_id`（`lib/agent/tools.ts:57`、`997`）。
4. `lib/agent/model.ts:129-140` 将 `arguments` 声明为 `type: object`、`additionalProperties: true`，没有按所选工具切换的输入 schema。
5. `lib/agent/tools.ts:1054-1072` 再执行严格的工具请求校验；例如 `document_type` 是知识结果字段而不是知识请求字段，会被拒绝。冻结副本的只读核对结果是：`{query, system_id}` 接受，带 `document_type` 的参数得到 `ToolValidationError` / `TOOL_VALIDATION_FAILED`。
6. `lib/agent/graph.ts:278-295` 将任何非模型异常（包括上述校验异常）统一转成 `TOOL_SELECTION_REJECTED`，不把具体异常暴露给用户，也不执行工具。

因此，工单和权限样例容易通过是有结构性原因的：`work_order_id`、`user_id` 和 `system_id` 同时出现在它们的请求与响应展示字段中；知识搜索唯一的必填 `query` 恰好没有出现在返回字段里。当前工具描述对“操作指引检索”和“当前事件查询”的语义边界也不够强，但它是次要的选工具风险，不能替代上述输入合同缺口作为本次 rejection 的根因。

## 已实施的最小修复

已在本任务授权范围内完成以下改动：

- `lib/agent/tools.ts:734-840` 增加独立的 `TOOL_INPUT_SCHEMAS`，并由 `describe()` 暴露为 `input_schema`。合同与现有请求校验一致，明确：
  - `work_order_query`: 必填 `work_order_id: string`；
  - `permission_query`: 必填 `user_id: string`、`system_id: string`；
  - `incident_query`: 可选 `system_id/site/site_id/scope: string`，至少一个非空；
  - `knowledge_search`: 必填 `query: string`，可选 `system_id: string`。
- 每个输入 schema 使用 `additionalProperties: false`、`required`、字符串长度和非空模式，incident 的“至少一个范围字段”由 `anyOf` 明示。返回 `fields` 仍只描述响应 evidence，没有把结果字段混入请求参数。
- `incident_query` 与 `knowledge_search` 的短描述补充了事件查询和 SOP/FAQ 检索的语义边界。这是提示澄清，不是场景短语分支。
- 保留现有 `validateCall`、严格未知键检查、只读策略和 grounding 校验；没有修改兼容别名、graph/prompts/model 或循环策略。

不要用 `knowledge_search` 的硬编码场景词、预写答案或更宽的参数 schema 解决此问题。

## 有界验证与实测范围

已运行以下不出网检查：

1. `node --import tsx --test tests/parity/tool-input-description.test.ts`：3/3 通过。覆盖四个工具的真实参数、required、额外键拒绝策略、incident 的至少一个范围字段、knowledge 的 `query` 与返回字段分离、语义描述及 schema 拷贝隔离。
2. 同一测试直接核对 `validateCall`：合法的 `knowledge_search({ query, system_id })` 通过；含 `document_type` 或缺少 `query` 仍被拒绝；空的 `incident_query` 仍被拒绝，单个站点字段通过。
3. `npx oxlint lib/agent/tools.ts tests/parity/tool-input-description.test.ts`：通过。
4. `npx oxfmt --check lib/agent/tools.ts tests/parity/tool-input-description.test.ts`：通过。

独立 tester 的冻结报告仍是唯一真实 provider SOP 证据：样例“站点故障响应升级/恢复边界”到达 `TOOL_SELECTION_REJECTED`、安全转人工且 evidence 为零；它没有提供 provider 当次的原始参数。按本任务边界没有再次调用真实 provider、改变传输方式或尝试绕过自动审核，也没有运行共享 build、Sites 操作、真实 DB。

此前尝试在受控环境发出一条真实 provider 诊断时，自动审批以“向非可信 DeepSeek 端点发送内部 prompt、工具 schema 和诊断上下文”拒绝了该动作；这次实现不再重试。因此本文没有把未执行的 live 调用写成通过证据，也没有输出任何 key/header/raw provider 敏感内容。

向主 PM 线程发送 backend 消费兼容确认也被自动审核拦截，未产生线程写入；静态源码核对显示现有消费只读取 `name/description/mode/timeout_seconds/retryable/fields`，新增 `input_schema` 是附加字段，不要求 graph/prompts/model 变更。

## 未知工单后的再次 ASK_USER

第二轮已经提供 `WO-UNSEEN`，工具返回 typed `not_found`，且所有状态字段为 `null`，没有 fixture 泄漏。若后续 ASK_USER 明确要求用户核对编号格式、补充缺失系统/站点范围，它可以是一次有界补充；本报告观察到的泛化“请补充对象标识”在标识已经给出的情况下没有新的可行动信息，属于无意义循环风险。

建议把它记录为产品语义改进：已有完整标识且结果为 `not_found` 时，优先 `REPLY` + `NOT_FOUND`；只有存在明确可由用户修正的标识/范围问题时才 ASK_USER，并限制为一次补充。它不构成数据安全缺陷，也不需要为 MVP1.0.2 扩展新的工具或流程。
