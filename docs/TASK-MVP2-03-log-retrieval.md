# TASK-MVP2-03 — MVP2.2 受限日志检索（开发任务卡）

Status: 已交付（2026-09-13），见 docs/TASK-MVP2-03-DELIVERY.md。Owner: 开发子代理（kimi-for-coding, high）。依赖: TASK-MVP2-01、02 已集成。上游约束: TASK-MVP2-000-overview.md。

## 版本目标

当工单、事件和 SOP 不能解释异常时，补充更细的运行记录证据。回答引用真实返回片段；证据不足时保持未知。

## 必须实现

1. 合成日志数据集
   - 与现有合成对象（系统、工单、事件、SOP 场景）通过明确标识与时间关联；带数据版本，便于演示与回归使用同一基础资料。
   - 延续现有合成数据边界（参照 tools.ts 中 SYNTHETIC_* 的组织方式，但日志量级更大，建议独立模块如 lib/logs/ 或 lib/agent/logs.ts）。
   - 覆盖：正常时段日志、错误爆发时段、不同级别（INFO/WARN/ERROR）、错误码、跨系统关联、与某 incident 时间重叠但无因果的记录（用于测试"相关≠根因"）。
2. log_query 只读工具
   - 查询条件：system_id（必填）、时间范围（start/end，必填且有最大跨度限制）、可选 level、error_code、keyword。
   - 有边界的检索：限制返回条数与输出长度；超限返回截断标记与总命中数；查询参数错误（跨度太大/格式错）返回明确错误而非静默空结果。
   - 结果状态复用现有 found / not_found / insufficient_evidence 语义；注册进 ToolRegistry 并纳入工具策略、证据绑定（grounding）、工具描述测试（tests/parity/tool-input-description.test.ts 等需要同步）。
3. 日志证据展示
   - 每条证据展示时间、来源（system/host）、级别、片段、查询条件；提示结果是否截断。
   - 回答与 UI 中"没有查到日志"不得表述为"没有异常"。
4. 与事件和工单关联
   - 对象/时间/标识一致时，Agent 可关联引用，但措辞上同时发生只能说明相关，不能直接认定根因（grounding/提示词层面落实）。
5. 接入排查与交接
   - MVP2.0 的排查步骤可将"查询日志"作为检查项，日志结果用于下一步建议；MVP2.1 交接材料可包含日志证据条目（带来源与查询条件）。

## 设计要点

- 模型负责决定何时查日志、构造查询条件、解读片段；代码负责参数校验、限量限时截断、证据装订。禁止预写"日志结论"。
- 时间处理明确时区基准（与现有合成数据一致），时间范围解析失败要给出可理解的错误。
- 旧能力不回归：四个既有工具行为不变，28 例回归 + MVP2.0/2.1 新增用例保持通过。

## 测试要求

- 单元测试：参数校验（跨度/格式/枚举）、限量与截断标记、not_found 语义、证据装订、与 incident 时间关联但措辞不越界。
- 回归用例追加：有匹配、无匹配、范围错误、结果过多截断、证据冲突（日志与工单状态矛盾时保持未知）五类。

## 写范围

lib/agent/**、lib/server/**、app/api/**、components/opsmind/**、tests/**、evals/**、docs/TASK-MVP2-03-*.md。禁止：.openai/**、Sites 发布、git push、修改 AGENTS.md。如确需改动前两版契约，交付记录中显式说明并向后兼容。

## 交付物

1. 代码+测试；2. `npx vitest run` 与 `npm run build` 实际通过；3. 交付记录 docs/TASK-MVP2-03-DELIVERY.md；4. 最终答复列出全部变更文件路径。
