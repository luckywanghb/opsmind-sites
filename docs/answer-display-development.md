# Grounded answer display fix

日期：2026-09-09

## 已确认的回归

生产页面的认证 owner 浏览器实例 `42800d35-c2a3-4a17-aade-aeae3375054d` 使用
`builtin-v2` 完成了 DeepSeek Pro、严格解析、图执行、D1/API 持久化和页面展示。
页面最后显示的是 renderer 生成的机器字段串：

```text
来源 work_order_query：查询结果状态=found；来源 work_order_query：工单编号=WO20260001；来源 work_order_query：当前处理人=U10108；来源 work_order_query：状态=APPROVING；来源 work_order_query：当前节点=设备主管审批；来源 work_order_query：已等待=4 小时。
```

第二个认证 owner 浏览器实例 `c6a95ca7-370c-4842-b847-73b9d7d8763f` 还复现了
`EQUIPMENT\_LEDGER\_VIEW`、`\#` 和字面量 `\n`。这两个实例没有显示出
DeepSeek、JSON 解码、传输或 UTF 编码故障。

链路为：DeepSeek 结构化 JSON → parser → typed graph plan →
`validateEvidenceReferences` → `renderGroundedResponse` → runtime 的
`finalReply`/assistant turn → API → `ChatWorkspace.tsx` 的 React 文本节点。

## 根因

`lib/agent/grounding.ts` 原 renderer 将每个 evidence 字段单独拼成
`来源 tool_name：label=value`，并对字段值调用 `escapeUntrustedText`。该转义函数
适合 Markdown 语境，却被 plain React 文本展示直接持久化和输出，所以反斜杠转义
字符被用户看见；字段也因此保持机器化平铺格式。

## 最小修复

- 保留现有 plan/schema、typed evidence 和 validator；不放宽字段或路径校验。
- 按 `evidenceId` 分组，同一来源的不同 evidence 记录分别展示，避免混合事实。
- 使用固定来源标题和字段项目行，布尔值显示为“是/否”，数组显示为可读列表；只对明确的 `source + fieldName` 做有限状态映射，未知值原样保留。
- 保留普通标点、下划线和换行；控制字符显示为 `[控制字符 U+XXXX]`，不静默删除，也不启用 HTML/Markdown 执行。
- 旧 D1 中已持久化的 `finalReply` 原文保持不变；历史内容不做盲目解码，用户重新提问后使用新 renderer。

同一合成工单字段的新输出为：

```text
工单查询结果：
• 工单编号：WO20260001
• 当前处理人：U10108
• 状态：审批中
• 当前节点：设备主管审批
• 已等待：4 小时
```

## 变更与验证

- `lib/agent/grounding.ts`：确定性可读 renderer、分组、有限映射和控制字符标记。
- `tests/parity/grounding-contract.test.ts`：展示格式、not-found/证据不足、权限标识、控制字符、原型属性未知枚举值和同源多 evidence 回归。
- `tests/independent/runtime-d1-composition.test.ts`：更新受 renderer 改变影响的最终回复断言。

已实际执行：`npx tsc --noEmit --pretty false --incremental false`、目标文件
`oxlint` 和 `git diff --check` 均通过。renderer 定向测试在新增最后一条“证据不足”
断言前为 11/11 通过；PM 冻结后该新增断言未重复执行，由独立 tester 接管。

D1 composition test 在允许本地 loopback 后为 10 通过、5 失败：一次是旧的
`APPROVING` 精确断言（随后已改为“审批中”），其余失败发生在既有 guard/rollback/
并发场景，与本 renderer 变更无关，需由独立 tester 按冻结工作树复核。

本轮没有 Sites 操作、生产配置修改、外部接口复测、git commit/push 或发布。
