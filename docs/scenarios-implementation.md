# MVP1.0.2 场景与合成数据实现

## 场景目录

`lib/scenarios/index.ts` 是场景目录对 UI 和验收工具的稳定入口。它导出：

- `SCENARIO_CATALOG`：版本号、六类顺序和场景集合；
- `SCENARIO_CASES`：16 个代表场景；
- `SCENARIO_CATEGORIES`、`SCENARIO_CATEGORY_LABELS`：类别 ID 与中文显示名；
- `SCENARIO_OUTCOMES`、`SCENARIO_OUTCOME_LABELS`：成功、追问、无结果和越权；
- `getScenarioCase`、`listScenarios`、`scenarioQueries`：只读查询辅助函数。

每个 `examples` 项只有 `query` 字段。`acceptance` 只声明期望行为、所需只读工具、终态动作和结果状态，不含答案、预写回复或证据片段。UI 可以直接把 `examples` 作为快捷提问入口，再把真实模型输出交给正常 chat 流程处理。

场景类别为工单、权限、故障、SOP、关联排查和边界。目录覆盖已登记对象成功查询、缺少标识追问、未知对象无结果、站点范围升级以及管理员权限或工单关闭等越权请求。目录不会路由请求，也不会替代模型理解、工具选择或 grounding。

## 四个只读工具与合成数据

`lib/agent/tools.ts` 仍只注册以下四个工具：

`work_order_query`、`permission_query`、`incident_query` 和 `knowledge_search`。原有 `WO20260001`、`U10023/EquipFlow`、`INC20260904001` 与 K001–K004 的响应字段和返回值保持不变。新增工单、权限、站点事件和 K005–K007 知识文档只扩展可查询对象，不新增写工具，也不改变响应 schema。

站点事件查询要求返回唯一匹配范围。仅提供同时命中多个系统的站点时返回 typed `not_found`，不把首条事件当作站点唯一事实；系统与站点一起提供时才返回对应记录。未知工单、用户/系统组合、站点或知识主题继续返回 typed `not_found`，不得从其他 fixture 推断答案。

## 知识文档注入合同

```ts
defaultToolRegistrations({
  knowledgeDocuments?: readonly KnowledgeDocument[],
}): ToolRegistration[]
```

无参调用继续使用 `DEFAULT_KNOWLEDGE_DOCUMENTS`，因此现有 parity、grounding、Worker probe 和旧会话测试无需改动。backend 在组装已发布配置 snapshot 时传入同一 `KnowledgeDocument` 形状；每次注册会基于传入的 ACTIVE 文档构造独立的有界词法检索闭包。传入空数组代表空知识 snapshot，不会回退到默认文档；RETIRED 文档不会参与检索。工具只返回选中片段的 provenance 与 excerpt，不暴露完整文档对象。

`DEFAULT_KNOWLEDGE_DOCUMENTS` 是只读导出，供 backend 初始化和配置默认值复用。场景代码不持有运行时配置，也不修改数据库、backend、runtime 或 UI。

## 验证

场景契约和 fixture/injection 测试位于 `tests/scenarios/`：

```sh
node --import tsx --test tests/scenarios/*.test.ts
node --import tsx --test tests/parity/*.test.ts
npx tsc --noEmit
```

测试验证了六类与 16 个样例范围、query-only 输入、四种行为覆盖、工具引用合法性、扩展 fixture 的 typed found/not-found、站点歧义 fail-closed、默认知识覆盖和自定义知识 snapshot 隔离。
