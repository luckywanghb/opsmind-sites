# MVP1.0.2 独立验收报告

日期：2026-09-08  
冻结提交：`0b90c678aaf193c5e903934170ba5253bc35139e`  
测试副本：`/tmp/opsmind-sites-mvp102-freeze`（由冻结提交 `git archive` 导出，复用共享 `node_modules`；未在共享产品树上测试）

## 结论

冻结提交中的场景目录、四个只读工具、grounding、图执行和 D1 持久化合同均通过现有自动化验收。六类场景共 16 个案例完整存在，示例只有输入，成功/追问/无结果/越权四种行为都有覆盖。

有一项真实 provider 观察缺口：SOP 样例在模型选择工具时触发了 `TOOL_SELECTION_REJECTED`，图按只读安全路径转人工，未产生知识证据。这个结果是安全失败，没有把未验证内容当成答案；它仍未满足该 live SOP 样例应成功检索的期望，需由后续冻结后的 provider/提示词工作单独复核。本轮没有重试以避免超出有界样本。

追问样例第一轮进入 `WAITING_USER`，第二轮查询未知工单返回了 typed `not_found` 证据，但模型再次选择 `ASK_USER`，因此终态也是 `WAITING_USER`。它保持了无结果边界，没有编造工单事实；验收文档允许语义终态合理变化，目录元数据的理想终态仍是 `REPLY`，所以该差异记录为 live 语义观察，不判为数据泄漏。

## 冻结内容核对

- 六类及数量：工单 3、权限 3、故障 2、SOP 3、关联排查 3、边界 2，共 16。
- 结果分布：SUCCESS 7、CLARIFICATION 2、NOT_FOUND 5、UNAUTHORIZED 2。
- `examples` 每项只含 `query`；未发现 `answer`、`response`、`expectedReply` 或证据片段。
- 工单 `WO20260001`–`WO20260005`、权限用户/系统组合、三条站点事件及知识文档 `K001`–`K007` 的字段相互一致，响应经过注册 schema 校验。
- 未知工单、未知权限组合、未知站点和未知知识主题返回 typed `not_found`，不从其他 fixture 补造事实；站点只给“星川基地”时因跨系统歧义 fail-closed。
- 工具注册仍只有 `work_order_query`、`permission_query`、`incident_query`、`knowledge_search`，全部是 `READ_ONLY`；越权写入请求没有可调用的 mutation 工具。
- `knowledgeDocuments` 注入只使用传入的 ACTIVE snapshot；自定义文档可检索，RETIRED 文档和默认文档不会串入该 snapshot，输入对象也未被修改。

## 自动化证据

在冻结副本中执行：

- `node --import tsx --test tests/scenarios/*.test.ts`：7/7 通过。
- `node --import tsx --test tests/parity/*.test.ts`：16/16 通过，旧工具/grounding/model parity 保持。
- `node --import tsx --test tests/independent/runtime-d1-composition.test.ts`：15/15 通过。
- `node --import tsx --test tests/independent/worker-http.test.ts`：2/2 通过。
- 完整 `tests/**/*.test.ts`：66/66 通过。
- `npx tsc --noEmit`：通过。
- `npm run build`：通过，生成独立副本的 `dist/server/wrangler.json`。

`npm run lint` 在冻结提交仍有 19 个错误，均位于既有 UI 基础组件或 hook（`components/ui/{breadcrumb,button-group,carousel,chart,field,input-group,input-otp,item,label,pagination,spinner}.tsx`、`hooks/use-mobile.ts`），不是本次场景/工具提交引入；场景、工具和 parity 测试没有 lint 错误。

## 有界真实 provider 样例

使用现有 `DeepSeekProvider → ModelGateway → LangGraph → ToolRegistry`，同一个进程内初始化临时 D1 并执行 6 条用户消息：

| 样例 | 输入意图 | 观察结果 | 当前运行证据 |
| --- | --- | --- | --- |
| 新工单 | `WO20260002` 状态/节点/处理人 | `RESOLVED`，`REPLY` | `work_order_query: found`；节点“现场处理”，处理人 `U10234` |
| 新权限 | `U10024` 在 EquipFlow 的导出权限 | `RESOLVED`，`REPLY` | `permission_query: found`；缺少 `EQUIPMENT_LEDGER_EXPORT` |
| 新 SOP | 站点故障响应升级/恢复边界 | `TRANSFERRED` | `TOOL_SELECTION_REJECTED`，无 evidence；图安全转人工 |
| 新故障 | 星川基地 EquipFlow 当前故障 | `RESOLVED`，`REPLY` | `incident_query: found`；事件 `INC20260904001`，状态 `ACTIVE` |
| 追问首轮 | “我的工单一直没有处理” | `WAITING_USER`，`ASK_USER` | 无工具调用、无 evidence |
| 追问第二轮/无结果 | 补入 `WO-UNSEEN` | `WAITING_USER`，`ASK_USER` | `work_order_query: not_found`，所有状态字段为 `null`，无 fixture 泄漏 |

真实样例只读取忽略文件 `.dev.vars` 中的 provider key 到进程内存；key 值没有出现在终端输出、测试脚本、报告或日志。临时 provider 样例脚本已从 `/tmp` 副本移除。

## 范围与剩余证据

本轮只验收冻结提交中的 `lib/scenarios/**`、`lib/agent/tools.ts` 及既有 baseline graph/adapter；共享工作树中进行中的 backend、UI、schema/config 变化不作为缺陷证据，也没有被修改或拿来替代冻结测试。Sites 发布、浏览器界面和新的 MVP1.1 配置流不在本轮范围内。

剩余主要证据是 live provider 对 SOP 工具选择的稳定性，以及未知结果后是否需要产品层固定为 `REPLY`；两者都应在下一次明确冻结后，以新的有限样本复核。
