# 答案显示修复独立测试

日期：2026-09-09

结论：renderer 展示验收通过：独立 renderer 断言 6/6、grounding parity 12/12、API projection 2/2、相关 UI 静态断言 3/3；联合结果 23/23。D1 合成套件部分阻塞，在冻结工作树与 `HEAD` 基线副本中都是 11/15 通过，剩余 4 个失败在本轮变更前已存在，因此不能把 D1 套件标为全绿。

## 冻结对象

- `lib/agent/grounding.ts` SHA-256：`b64f6e74fe6182f17aa4da5f727b0592a09d17eea53283fa452ff32dde72b005`
- 新增独立测试：`tests/independent/answer-display.test.ts`
- 独立测试 SHA-256：`dd4127862f3a82edb06238c9a20ee5f411f29da3dd6b7afa6efe339d8c09db38`
- 本独立测试员没有修改产品源码或原有测试；只新增独立测试和本交接文档。
- D1 测试使用 `MockModelProvider` 和 Wrangler 本地 D1，不调用外部模型或外部接口。

## 实际命令与结果

| 命令 | 结果 |
| --- | --- |
| `node --import tsx --test tests/independent/answer-display.test.ts` | 6/6 通过，exit 0 |
| `npx oxlint tests/independent/answer-display.test.ts` | 通过，exit 0 |
| `npx oxfmt --check tests/independent/answer-display.test.ts` | 通过，exit 0 |
| `npx tsc --noEmit --pretty false --incremental false` | 通过，exit 0 |
| `node --import tsx --test tests/parity/grounding-contract.test.ts`（与 D1 联合执行时的 parity 子集） | 12/12 通过，exit 0 |
| `node --import tsx --test tests/api/projections.test.ts` | 2/2 通过，exit 0 |
| `node --import tsx --test tests/ui/basic-ui-fix.test.ts` | 3/3 通过，exit 0 |
| `node --import tsx --test tests/independent/answer-display.test.ts tests/parity/grounding-contract.test.ts tests/api/projections.test.ts tests/ui/basic-ui-fix.test.ts` | 23/23 通过，exit 0 |
| `npx oxlint lib/agent/grounding.ts tests/parity/grounding-contract.test.ts tests/independent/runtime-d1-composition.test.ts` | 通过，exit 0 |
| `npx oxfmt --check lib/agent/grounding.ts tests/parity/grounding-contract.test.ts tests/independent/runtime-d1-composition.test.ts` | exit 1；仅冻结产品文件 `lib/agent/grounding.ts` 有格式提示，未为绕过冻结而修改 |
| `node --import tsx --test tests/independent/runtime-d1-composition.test.ts`（冻结工作树，允许 Wrangler loopback） | 11/15 通过，4 项失败 |

受限沙箱内先执行的 parity + D1 联合命令中，D1 只能在测试入口前报告 `listen EPERM 127.0.0.1`；在允许本地 Wrangler loopback 后取得了上表的有效 D1 结果。

## 独立展示覆盖

新增测试用真实注册的四个只读工具取得结果，再交给 renderer：

- `work_order_query`：`APPROVING` 显示为“审批中”，保留处理人和普通标点。
- `permission_query`：`EQUIPMENT_LEDGER_VIEW`、数组和下划线保持可读原值。
- `incident_query`：`ACTIVE` 显示为“进行中”，影响描述保持原文。
- `knowledge_search`：来源片段中的 `# 设备台账导出\n\n...` 保持真实换行，不显示 `\\#` 或 `\\n`。

另覆盖了同源多 evidence 分组、未知 `constructor`/`toString`/`__proto__` 枚举值、TAB/NUL/DEL/零宽字符/Unicode 行分隔控制字符的可见标记、CRLF 归一、grounding 未声明字段和 terminal mismatch fail-closed，以及 `TRANSFER_HUMAN` 的只读边界。

React 断言确认答案以文本节点进入 `<p className="opsmind-assistant-content">{turn.content}</p>`；SSR 会将 `<img ...>` 等注入内容转义为文本，源码没有在该路径使用 `dangerouslySetInnerHTML`。现有 CSS 的 `white-space: pre-wrap` 保留真实换行。

## D1 失败归因

为区分本轮 renderer 影响，使用 `git archive HEAD` 建立隔离副本，复用同一依赖和已生成 Wrangler 配置，执行同一 D1 测试命令。`HEAD` 基线同样为 11/15 通过，且以下四项以同样断言失败：

1. `a later structured model failure preserves prior safe trace and records the actual failed node`：实际 trace 为 `select_tool blocked / TOOL_SELECTION_REJECTED` 后 `generate_handoff failed`，与期望的完整查询 trace 不同。
2. `run terminal failure rolls back terminal parent/children and releases the conversation claim safely`：`activeRunId` 实际为 `run-terminal-failure`，期望为 `null`。
3. `conversation terminal failure rolls back assistant/checkpoint while preserving the SUCCEEDED run boundary`：实际先得到 `MODEL_STRUCTURED_OUTPUT_INVALID`，期望 `CONVERSATION_PERSISTENCE_UNAVAILABLE`。
4. `same-thread competing runtime requests yield one success, one conflict, and one durable USER turn`：成功结果计数实际为 `0`，期望为 `1`。

这四项不涉及 renderer 输出断言；冻结树和 `HEAD` 基线的同名、同断言失败提供了既有失败证据。其余 D1 通过项覆盖真实工单样本的 D1 持久化往返、ASK_USER 续接、四工具场景、CLOSED/HANDOFF、C06、模型失败、初始 RUN/会话写失败、owner 隔离、snake_case projection 和旧历史原文 projection。

本轮未执行 Sites、发布、git commit/push、真实模型或外部服务调用。最终状态：答案 renderer 通过；完整 D1 交付门仍被上述四个已存在的 D1 测试失败阻塞。
