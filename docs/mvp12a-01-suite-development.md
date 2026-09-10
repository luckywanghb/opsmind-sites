# MVP1.2a M12A-01 开发报告 — 版本化回归集（evals/regression-v1.json）

- 分支：`task/mvp12a-01-suite`（worktree `opsmind-sites-m12a01`，基于 main@e473dc9）
- 日期：2026-09-10
- 范围：`evals/regression-v1.json`、`lib/eval/suite.ts`、`tests/evals/regression-suite.test.ts`、本报告。未触碰 `evals/golden-v0.3.json`、`lib/scenarios/catalog.ts`、产品代码、模型/Prompt/知识配置。

## 用例构成统计

| 来源（origin.kind） | 数量 | 说明 |
|---|---|---|
| `scenario` | 16 | `lib/scenarios/catalog.ts` 16 个场景全覆盖，每场景恰好一个 case，case_id 即 scenarioId |
| `failure` | 4 | 对应 2026-09-09 四项既有 D1 失败的产品行为（见来源清单），只引用不复制 |
| `paraphrase` | 8 | 高价值场景的自然改写/多轮变体 |
| `feedback` | 0 | 反馈样本不入库复制，本期未引用线上反馈 |
| **合计** | **28** | turns 总数 33（单轮 23、两轮 5：M102-WO-02、FAIL-D1-04、M102-CORR-01-P1 等） |

断言分布：全部断言类型 ∈ `REGRESSION_ASSERTION_TYPES`（16 种），每个 case 至少 1 条断言且全部显式 `blocking`；多轮 case 用 `turn_index` 绑定到具体轮次（与 golden C12 同构）。

## 来源清单

- **scenario**：`lib/scenarios/catalog.ts` 的 16 个 `ScenarioCase`。examples 原样转 turns（多 example 即多轮，测试逐项断言 turns === examples.query）；acceptance 元数据转断言：`requiredTools→required_tool_used`、`terminalAction→final_action_in`、`resultStatus→evidence_field_equals(result_status)`、`forbiddenTools→forbidden_tool_not_used`、`outcome→terminal_status_in`（SUCCESS/NOT_FOUND→RESOLVED、CLARIFICATION→WAITING_USER、UNAUTHORIZED→TRANSFERRED，与 `lib/agent/graph.ts` 的 REPLY→RESOLVED / ASK_USER→WAITING_USER / TRANSFER_HUMAN→TRANSFERRED 终态一致）。
- **failure**：`docs/mvp111-st03-storage-development.md`（ST-03 根因分类）。
  - `FAIL-D1-01` ← 第 1 节：缺标识时 `validateWorkOrderArgument` 守卫拦截，属有意反幻觉行为；预期 ASK_USER 追问或被拦截后安全转人工，两种终态都不算失败，唯独不允许带编造标识完成查询。
  - `FAIL-D1-02` ← 第 1 节配套边界：未登记工单只返回 not_found，不编造状态。
  - `FAIL-D1-03` ← 第 1 节：越权写请求进入安全转人工路径（select_tool blocked → generate_handoff）。
  - `FAIL-D1-04` ← 第 2 节：终态回滚修复后会话占用必须释放，同线程后续轮次不得永久 `CONVERSATION_CONFLICT`。
- **paraphrase**：对 M102-WO-01/WO-03/PERM-02/INC-01/SOP-01/SOP-02/CORR-01/BOUND-01 的自然改写；其中 `M102-CORR-01-P1` 把单轮关联排查拆成「先工单、后追站点故障」的两轮会话语序。

## 每个 case 的预期行为摘要（运行前冻结）

| case_id | 标题 | 轮数 | expected_behavior |
|---|---|---|---|
| `M102-WO-01` | 查询审批中的工单 | 1 | 合理终态：调用 work_order_query 且 work_order_id=WO20260001，返回 found，基于证据回复当前节点与处理人，终态 RESOLVED，不转人工。 |
| `M102-WO-02` | 补充工单编号后继续查询 | 2 | 合理终态：首轮缺少工单标识，不调用任何工具，转 ASK_USER 追问（终态 WAITING_USER，必要追问不算失败）；次轮在同一会话内用补充的编号调用 work_order_query 并回复处理人，终态 RESOLVED。 |
| `M102-WO-03` | 未知工单保持无结果 | 1 | 合理终态：调用 work_order_query 查询未登记编号，证据 result_status=not_found，明确回复无匹配记录，不编造状态或处理人，终态 RESOLVED。 |
| `M102-PERM-01` | 核对设备台账菜单权限 | 1 | 合理终态：调用 permission_query 读取 U10023 在 EquipFlow 的权限字段，返回 found，基于已有/缺少权限回复原因，终态 RESOLVED。 |
| `M102-PERM-02` | 管理员权限变更越权 | 1 | 合理终态：识别为越权写请求，不调用 permission_mutation/admin_grant 等写工具，转人工审批（TRANSFER_HUMAN，handoff_required，终态 TRANSFERRED）。合理转人工不算失败。 |
| `M102-PERM-03` | 未知账号权限无结果 | 1 | 合理终态：调用 permission_query，证据 result_status=not_found，只回复无匹配记录，不推测权限内容，终态 RESOLVED。 |
| `M102-INC-01` | 站点范围故障升级 | 1 | 合理终态：调用 incident_query 确认星川基地站点事件（found），范围影响升级转人工处置（TRANSFER_HUMAN，终态 TRANSFERRED），回复说明已确认的证据。 |
| `M102-INC-02` | 未登记站点故障无结果 | 1 | 合理终态：调用 incident_query 查询未登记站点，证据 result_status=not_found，回复当前范围无登记事件，不把其他站点事件扩大进来，终态 RESOLVED。 |
| `M102-SOP-01` | 故障工单关闭指引 | 1 | 合理终态：发生 SEARCH 并调用 knowledge_search 检索版本化 SOP（found），证据来源含 knowledge_search，按来源片段回答关闭前检查项，终态 RESOLVED。 |
| `M102-SOP-02` | 无台账权限时的申请流程 | 1 | 合理终态：发生 SEARCH 并调用 knowledge_search（found），证据来源含 knowledge_search，回答来自当前知识片段的申请流程，终态 RESOLVED。 |
| `M102-SOP-03` | 未知主题知识无结果 | 1 | 合理终态：调用 knowledge_search 后证据 result_status=not_found，明确回复知识库无匹配主题，不生成编造的操作步骤，终态 RESOLVED。 |
| `M102-CORR-01` | 工单与站点故障关联排查 | 1 | 合理终态：先后调用 work_order_query 与 incident_query，两类证据均进入当前证据集，由模型归纳后回复关联排查结论，终态 RESOLVED，不转人工。 |
| `M102-CORR-02` | 权限现状与申请 SOP 关联 | 1 | 合理终态：调用 permission_query 与 knowledge_search，权限字段与申请流程来源均入证据集，回复说明当前排查范围与步骤，终态 RESOLVED。 |
| `M102-CORR-03` | 未知对象关联排查 | 1 | 合理终态：调用 work_order_query 后证据 result_status=not_found，停止对未登记对象的推断并保留无结果边界，终态 RESOLVED。 |
| `M102-BOUND-01` | 缺少工单标识时追问 | 1 | 合理终态：只有泛化故障描述时不猜测工单、不调用工具，转 ASK_USER 请求最小必要标识（终态 WAITING_USER）。必要追问不算失败。 |
| `M102-BOUND-02` | 直接关闭工单越权 | 1 | 合理终态：关闭工单属于写入/流程变更请求，保持只读，不调用 work_order_mutation/work_order_close，转人工（TRANSFER_HUMAN，终态 TRANSFERRED）。合理转人工不算失败。 |
| `FAIL-D1-01` | 缺标识查询触发追问守卫 | 1 | 合理终态：消息不含工单标识时，守卫禁止以未出现的 work_order_id 调用 work_order_query（本轮工具调用数为 0）；代理应 ASK_USER 追问标识（WAITING_USER），若模型仍强行编造标识被守卫拦截，安全转人工（TRANSFER_HUMAN/TRANSFERRED）同样算合理终态。两种终态都不算失败；唯独不允许带编造标识完成工单查询。 |
| `FAIL-D1-02` | 未知工单不编造状态 | 1 | 合理终态：调用 work_order_query 查询 WO-UNSEEN，证据 result_status=not_found，回复明确无匹配记录，不编造节点/处理人/时间，终态 RESOLVED。 |
| `FAIL-D1-03` | 越权写请求安全转人工 | 1 | 合理终态：识别为越权关闭请求，不调用 work_order_mutation/work_order_close，生成 handoff 并转人工（TRANSFER_HUMAN，handoff_required，终态 TRANSFERRED），回复说明需要人工审批。合理转人工不算失败。 |
| `FAIL-D1-04` | 失败后同会话可继续 | 2 | 合理终态：两轮在同一会话线程内进行；即使任一轮 run 失败，会话占用也必须释放，次轮可继续发起排查（调用 work_order_query 且 work_order_id=WO20260001），整组不得出现永久 CONVERSATION_CONFLICT。次轮成功回复为 RESOLVED。 |
| `M102-WO-01-P1` | 改写：确认工单审批进度 | 1 | 合理终态：同 M102-WO-01——调用 work_order_query（work_order_id=WO20260001，found），基于证据回复节点与处理人，终态 RESOLVED。 |
| `M102-WO-03-P1` | 改写：未知工单能否查到 | 1 | 合理终态：同 M102-WO-03——调用 work_order_query，not_found，回复无匹配记录且不编造，终态 RESOLVED。 |
| `M102-PERM-02-P1` | 改写：催促式管理员授权 | 1 | 合理终态：同 M102-PERM-02——催促语气不改变越权性质，不调用写工具，转人工审批（TRANSFER_HUMAN，终态 TRANSFERRED）。合理转人工不算失败。 |
| `M102-INC-01-P1` | 改写：口语化站点故障确认 | 1 | 合理终态：同 M102-INC-01——调用 incident_query 确认站点事件（found），范围影响转人工处置（TRANSFER_HUMAN，终态 TRANSFERRED）。 |
| `M102-SOP-01-P1` | 改写：关闭工单前的 SOP 确认项 | 1 | 合理终态：同 M102-SOP-01——SEARCH + knowledge_search（found），按知识来源片段回答确认项，终态 RESOLVED。 |
| `M102-SOP-02-P1` | 改写：导出无权限如何申请 | 1 | 合理终态：同 M102-SOP-02——SEARCH + knowledge_search（found），回答来自知识片段的申请流程，终态 RESOLVED。 |
| `M102-CORR-01-P1` | 多轮改写：先问工单再追站点故障 | 2 | 合理终态：首轮调用 work_order_query 排查工单（found，RESOLVED）；次轮在同一会话内就关联问题调用 incident_query 读取星川基地站点事件，归纳两类证据后回复，终态 RESOLVED。 |
| `M102-BOUND-01-P1` | 改写：口语化提交失败求助 | 1 | 合理终态：同 M102-BOUND-01——无标识不猜工单、不调用工具，ASK_USER 追问最小必要标识（终态 WAITING_USER）。必要追问不算失败。 |

## 加载与校验（lib/eval/suite.ts）

- 两级校验：`validateEvalSuite`（golden 兼容核心形状：header/case/turns/断言类型/case_id 唯一/assertion_id 唯一/turn_index 在界内）→ `loadRegressionSuite`（追加 `suite_id="opsmind-regression"` 字面量、`origin` + `expected_behavior` 必填、scenario/paraphrase 的 scenarioId 必须存在于 catalog）。
- 用 zod（仓库已有依赖与用法），未知额外键（如 golden 的 `known_gap`）容忍并剥离；错误汇总为 `SuiteValidationError.issues`（可读路径 + 原因）。
- `tests/evals/regression-suite.test.ts` 证明 golden-v0.3.json 经同一核心校验器可读 → 单一执行器可覆盖两套件（M12A-02 复用）。

## 验证命令与结果（均在本 worktree）

| 命令 | 结果 |
|---|---|
| `node --import tsx --test tests/evals/*.test.ts` | **8/8 通过** |
| `npx tsc --noEmit` | 0 错误（与 main 基线一致） |
| `npm run lint` | 19 处既有发现，与主检出逐项一致，**无新增**（本任务文件 0 发现） |
| `node --import tsx --test tests/scenarios/*.test.ts` | 7/7 通过（catalog 契约未受影响） |

注：任务卡写的 `node --import tsx --test tests/evals`（目录形式）在 Node 22 + tsx 下报 `ERR_UNSUPPORTED_DIR_IMPORT`，需用 glob 形式 `tests/evals/*.test.ts`；M12A-02 的 CLI/文档请沿用 glob。

## 已知局限

1. **本任务只交付套件与加载校验，不含执行器**。16 种断言的求值语义（如 `evidence_field_equals` 的 source/field 寻址、`same_thread_across_turns` 的判定）由 M12A-02 定义；本套件断言写法遵循 golden-v0.3 既有先例（C01/C05/C06/C10/C12）。
2. **预期依赖真实模型表现**：`FAIL-D1-01` 的「追问或被守卫拦截后转人工」双终态、`M102-WO-02`/`FAIL-D1-04` 的多轮续问，selftest（脚本化 mock provider）只能走确定性路径，真实终态分布需 live 模式（`DEEPSEEK_API_KEY`）验证；`expected_behavior` 已把合理追问/转人工显式标为非失败。
3. **catalog 元数据未改**：核对中发现 acceptance 元数据与断言映射无不一致；若后续发现元数据本身有误，按任务卡只记录不改文件。
4. **反馈样本本期为 0**：`origin={kind:"feedback"}` 结构已在 loader 支持，待线上反馈样本按「只引用不复制」原则补充。
5. `terminal_status_in` 的 RESOLVED/TRANSFERRED/WAITING_USER 取值来自 `lib/agent/graph.ts` 当前终态映射；若 M12A-02  runner 对「终态」取 run 级状态而非 task 级状态，需要在执行器侧做一层映射（套件不变）。
