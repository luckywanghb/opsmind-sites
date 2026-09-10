# M12A-02 开发报告 — 回归执行器 + 断言求值 + 规则检查 + 报告

Status: 已完成开发（2026-09-10，k3-256k/high）。selftest 链路确定性全绿；live 模式代码就绪但本地无 DEEPSEEK_API_KEY，真实回归属用户侧执行步骤。

## 范围与边界

只新增/修改任务卡允许的文件：

| 文件 | 说明 |
| --- | --- |
| `lib/eval/assertions.ts` | 16 种断言的确定性求值器，blocking / 非 blocking 分开计 |
| `lib/eval/runner.ts` | 真实 runtime 组装（getPlatformProxy + D1 + ToolRegistry + ModelGateway），逐 case 顺序跑 turns，双模式 provider |
| `lib/eval/checks.ts` | 证据绑定校验、无根据断言抽查标记、格式失败、追问轮数 |
| `lib/eval/report.ts` | result.jsonl + report.md 渲染 |
| `scripts/regression/run.ts` | CLI：`--suite --mode selftest\|live --script --out` |
| `scripts/regression/fixtures/` | selftest 样例套件 + 脚本（3 case：REPLY / 追问续查 / 转人工） |
| `tests/regression/` | 求值器单测 + checks 单测 + selftest 端到端 + live 门禁 |
| `lib/agent/model.ts` | **仅最小附加**：`ModelUsage` 类型 + `ModelMetadata.usage?` + DeepSeekProvider 解析响应 usage；不改变任何现有运行行为 |
| `docs/regression/selftest-sample/` | selftest CLI 实跑产物（result.jsonl + report.md） |

golden 兼容：`parseRegressionSuite` 容忍缺省 `origin` / `expected_behavior`（已验证 `evals/golden-v0.3.json` 9 个 case 可加载）。

## 模式设计

- **selftest**：`--script` 提供 case_id → 逐轮响应队列，MockModelProvider 脚本化驱动真实 LangGraph + 真实工具 fixture + 真实 D1。缺脚本条目即 setup 错误退出，不静默跳过。
- **live**：DeepSeekProvider；启动前校验 `DEEPSEEK_API_KEY`，缺失即诚实报错退出（exit 2，NO SILENT FALLBACK），禁止静默回退 mock。环境变量透传 base url / 模型 / reasoning effort / 超时。
- 每个 case 独立 provider/gateway/runtime；turns 在同一线程顺序执行（首轮新建 thread，后续轮复用 threadId）；某轮失败则跳过后续轮并如实计为未完全执行。
- 每轮记录：runId、终态、understanding、决策序列（全部 decide_action）、工具执行（select_tool completed 步骤）与模型侧选择参数、证据、耗时、错误码、配置身份（config version / app / build，来自 run.runtimeMetadata）。
- `RecordingModelProvider` 包装在 provider 与 gateway 之间，按轮捕获任务、模型、延迟、usage 与原始输出，供工具参数求值、生成计划证据绑定校验与成本汇总使用。

## 断言语义约定（求值器）

- `intent_in` / `request_type_in` / `risk_signal_in` 读**首轮**（case 意图由首条消息定义，续查轮可合理变为 CONTINUE_CASE）。
- `terminal_status_in` / `final_action_in` / `handoff_required` / `reply_nonempty` 读**末个已执行轮**；终态比较大小写不敏感（golden 的 `WAITING_USER` 匹配 runtime 的 `waiting_user`）。
- 工具使用计数与 required/forbidden 判定以**已执行**选择为准；`tool_argument_equals` 读模型侧选择参数记录。
- `action_occurred` 扫描全部轮的完整决策序列（SEARCH→REPLY 等中间决策均可见）。
- 期望形状不合法的断言计为失败并给出原因，不抛崩套件。
- 合理转人工 / 必要追问不计失败：由 case 的 `expected_behavior` 与断言（如 `handoff_required` / `action_occurred: ASK_USER`）表达，fixture ST-02/ST-03 即示例。

## Usage 可得性结论

- DeepSeekProvider 现解析响应载荷的 `usage`（`input_tokens` / `output_tokens` / `total_tokens`，兼容 `prompt_tokens` / `completion_tokens`），挂到 invocation metadata；runner 按 case 与整组汇总。
- selftest（mock）不产出 usage → 报告如实标“未知”，成本不估算、不以零冒充。
- live 模式本地未实跑（无 DEEPSEEK_API_KEY）：usage 捕获链路已就绪并随调用记录，但 DeepSeek 是否稳定返回 usage 字段、以及对应单价成本，需首次真实运行时确认；取不到时报告自动落“未知”。

## 已知局限

- `tool_argument_equals` 依据模型侧 TOOL_SELECTION 记录；结构化纠错重试时可能含被纠正作废的一次选择（计数类断言不受影响，因其走已执行步骤）。
- 无根据断言抽查是**标记**（工单号/人员/事件/文档号/大写常量标识未在当轮证据出现即 flag），供人工复核，不判死；可能有误报。
- 证据绑定校验在运行图已有 validateEvidenceReferences 的基础上做端到端复核（计划引用 id + 顶层字段须存在于当轮证据）。
- live 真实回归与 `evals/regression-v1.json`（M12A-01 产物）的联跑属用户侧步骤：补齐 key 后执行 `node --import tsx scripts/regression/run.ts --suite evals/regression-v1.json --mode live --out docs/regression/live`。

## 验证证据

- `node --import tsx --test tests/regression/*.test.ts`：22/22 通过（断言单测 16 型、checks 单测、selftest 端到端 ×4、live 门禁、报告渲染、schema 拒绝）。
- 全量 `node --import tsx --test tests/*/*.test.ts`：**185 通过 / 0 失败 / 2 跳过**（基线 163/0/2，新增 22，无劣化）。
- `npx tsc --noEmit`：0 错误；`npm run build`：通过；`npm run lint`：19 个错误全部为预存 components/ui 与 hooks 项，新增文件 0 告警。
- selftest CLI 实跑：`mode=selftest cases=3 passed=3`，产物见 `docs/regression/selftest-sample/`（report.md 含通过率、证据校验、抽查标记、格式失败率、追问轮数、耗时、失败原因分布、usage=未知）。
- 端到端测试同时证明：两次运行结果向量完全一致（确定性）；冻结期望被篡改时仅该 case 失败且失败类型如实上报。
