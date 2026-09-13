# TASK-MVP2-04 — MVP2.0–2.2 独立测试报告

日期：2026-09-13。测试人：独立测试子代理（kimi-for-coding, high）。对象：`main @ 4dccb53`（产品冻结后 HEAD）。
约束遵守：未改任何产品代码（vitest 调试期间对 node_modules/vinext 的两行临时日志已还原并核验，`git status` 干净）；所有结论均基于实际执行，未执行项单列。

## 1. 环境

- 仓库：`/Users/hongbo/vscode/agent/opsmind-sites`，Node v22.22.3，macOS（Asia/Shanghai）。
- vitest 依赖 `/tmp/opsmind-vitest` 符号链接完好，无需重建。
- 模型：DeepSeek（密钥取自 `.dev.vars`，以环境变量注入，未打印、未落盘）；配置身份 `builtin-v2`。
- **沙箱限制记录**：沙箱内 `npx vitest run` 因 miniflare D1 本地端口监听权限在 12 分钟无输出挂起（Ctrl-C 终止）；按交付记录说明申请提权在沙箱外运行，10.33s 完成。live 回归与本地服务器亦在沙箱外运行。
- **浏览器 E2E 环境**：测试机屏幕锁定，CUA 无法自动解锁；改用 headless Chrome 152（独立 profile `/tmp/opsmind-e2e-profile`，CDP 端口 9333）驱动真实浏览器渲染 + 真实模型。本地 `npm run start`（wrangler dev 8787，构建产物）API 报 `CONVERSATION_PERSISTENCE_UNAVAILABLE`（本地 D1 未初始化 schema），改用 `npm run dev`（vinext dev 3000）。本地 SIWG 模拟登录：访问 `/signin-with-chatgpt?return_to=%2F` 自动建立 `local_seedy` 会话（与生产一致的"伪造身份头被剥离"行为：外部注入 `oai-authenticated-*` 头无效，属平台模拟而非产品缺陷）。E2E 结束后 headless Chrome 已关闭、profile 已弃用。

## 2. 实际执行清单

| # | 检查 | 命令/方式 | 结果 |
|---|---|---|---|
| 1 | vitest 全量 | 沙箱内挂起后，沙箱外 `npx vitest run` | ✅ 291 passed / 2 skipped（49 文件，含 D1/miniflare 用例），与基线一致；跳过 2 例为需显式开启的 compare/live opt-in |
| 2 | 构建 | `npm run build`（沙箱内） | ✅ 通过（14 路由，含 `/api/v1/threads/:threadId/handoff`） |
| 3 | lint | `npm run lint`（oxlint，沙箱内） | ✅ 0 错误 |
| 4 | live 回归全量 | 沙箱外 `DEEPSEEK_API_KEY=... node --import tsx scripts/regression/run.ts --suite evals/regression-v2.json --mode live --out docs/regression/mvp2-live-20260913` | ✅ 已执行，42 例 28 通过（见 §3），产物 `report.md`+`result.jsonl`，耗时 821s |
| 5 | 浏览器路径1 正常解决 | headless Chrome + 真实模型 | ✅ SOP-WO-APPROVAL-001 v1.1 五步流程走完，RESOLVED（截图 02–06） |
| 6 | 浏览器异常分支 | 同上 | ✅ 步骤2"问题仍在"命中"审批人无权限"分支直达 S5 升级处理（截图 04） |
| 7 | 浏览器路径3 无法执行→结束→交接 | 同上 | ✅ 无法执行×2 → EXITED_UNRESOLVED 小结；显式"转人工"后交接材料生成；⚠️ 裸"生交接单"措辞 3/3 失败（见 P1-1） |
| 8 | 交接复制/Markdown 导出 | UI 点击 + Blob 捕获 | 导出 ✅（内容验证）；复制按钮 ✅ 点击与状态反馈，剪贴板内容 headless 不可读（部分验证） |
| 9 | 用户补充 | UI 输入保存 | ✅ 保存并标注"未经系统验证，不作为系统证据"，刷新后持久（截图 18/19） |
| 10 | 刷新恢复 | 两次 Page.reload + 重开线程 | ✅ 已解决线程与交接线程均完整恢复，不重复推进 |
| 11 | 暂停/继续 | UI 按钮 | ✅ PAUSED→PRESENT_STEP 回到当前步骤，无重复推进（截图 10/11） |
| 12 | 措辞诚实性 | 全页 innerText 扫描 + 导出 MD 检查 | ✅ 全界面 0 处"已提交/已转派"；"已生成交接材料"+否定式"未提交/尚未提交"；7 处"未经系统验证" |
| 13 | 日志检索（有匹配） | 浏览器真实查询 | ✅ 查询条件回显/3 条片段/关联 INC20260904001/数据版本/截断标记；"证据不足不作结论"；DUPLICATE_TOOL_CALL 拦截可见（截图 20） |
| 14 | 旧四类查询各一例 | 浏览器 | ✅ 工单 WO20260001 / 权限 U10023 / 事件星川基地 / 知识台账流程，均 found 且证据绑定（截图 21–24） |
| 15 | 设置页/实验入口 | 打开 `/settings` | ✅ 五栏目（知识内容/业务 Prompt/模型路由/配置实验/改进样本）渲染完整；主区"配置暂不可用"系本地 dev 无 D1 配置持久化（API 503 `CONFIG_PERSISTENCE_UNAVAILABLE`），错误态呈现正常，非回归 |

## 3. live 回归结果（suite 2.2，42 例，真实 DeepSeek）

- **总通过率 28/42（66.7%）**；执行失败 0；证据绑定校验全过；格式失败 0/67 轮。
- **v1 既有 28 例：24/28**。失败：M102-SOP-03（未用 knowledge_search）、M102-CORR-03（转 ASK_USER 未查工单）、M102-INC-01-P1、M102-SOP-02-P1。对比 MVP1.2 基线 22/28：v1 部分不退化，失败集合每次运行不同（模型非确定性行为漂移，非代码回归）。
- **M20-SOP-01..06 全部失败**：主因断言 `no troubleshooting session recorded`——live 模型把 SOP 场景当普通诊断直接回答/追问/结束，ACTION_DECISION 未选 SOP_GUIDE（6/6）。
- **M21-HANDOFF-01..03 全部失败**：均依赖排查会话建立，连带 `handoff_document_present`/`handoff_sections_present`（M21-HANDOFF-03 实际生成了 TRANSFERRED 但 steps_taken 为空）。
- **M22-LOG-01..04 通过**（有匹配/无匹配且措辞守界/范围错误修正/截断标记）；**M22-LOG-05（证据冲突保持未知）失败**：模型选 work_order_query 而未选 log_query。

## 4. 问题列表

### P1-1（功能错误）live 模型下排查/交接动作路由成功率极低，产品自身提示话术失效
- 证据：live 回归 M20 6/6、M21 3/3、M22-LOG-05 失败；浏览器复现：EXITED_UNRESOLVED 后按产品自己提示回复"生成交接单"3/3 失败（两次空回复"本次运行未返回最终文字回复"、一次直接 END_CONVERSATION；trace 显示模型反复选 SOP_GUIDE 而会话终态被拒 NOT_SOP，循环至 SOP_SESSION_TERMINAL 拦截），改用显式"转人工并生成交接单"措辞 1/1 成功。
- 影响：面试官按 UI 快捷按钮/提示话术操作会走到死路；MVP2.0–2.2 的核心演示链路（排查→交接）在真实模型下不可靠。
- 复现：见 `docs/regression/mvp2-e2e-20260913/14/15/16` 截图与 run trace（Run f84cd5e0、e67b6150、2ed55465）；live `result.jsonl` M20/M21 各例。
- 归因：mock/冻结脚本下全绿（291 单测含真实 graph 端到端），问题集中在 ACTION_DECISION/SOP_GUIDE 选择的提示词强度与"生成交接单→TRANSFER_HUMAN"语义映射；建议父代理决策修复提示词/路由或在交付声明中降级验收口径。

### P2-1（体验）live 个别轮次最终回复为空
- M20-SOP-01 live 断言 `reply_nonempty: final reply empty`（该轮 final_action=ASK_USER/END_CONVERSATION）。浏览器 E2E 未见空回复；单测有非空断言约束。记为 live 表现观察项。

### P2-2（观察）v1 用例 4 例失败为模型行为漂移
- 每轮 live 运行失败集合不同（本轮 M102-SOP-03/CORR-03/INC-01-P1/SOP-02-P1），非代码回归；回归判死口径对非确定性模型偏严，建议父代理评估是否引入重试或放宽。

### P3-1（建议）本地 dev 配置编辑与复制内容验证受限
- `/settings` 配置面在本地 dev 无 D1 时 503（环境限制）；复制按钮剪贴板内容 headless 下不可读（以代码证据与导出产物旁证）。均建议在生产验收阶段补做。

## 5. 通过明细（浏览器端到端）

| 检查点 | 结果 | 证据 |
|---|---|---|
| 正常解决→RESOLVED，"解决状态来自你的确认" | ✅ | 06-sop-resolved.png |
| 分支命中（非线性推进） | ✅ | 04-sop-branch.png |
| 无法执行上限→未解决小结（事实/步骤/未知/建议） | ✅ | 13-unable-2.png |
| 交接材料：来源标注/用户补充分离/未验证降级/仅"已生成" | ✅ | 15/17 截图 + handoff-export-sample.md |
| Markdown 导出内容 | ✅ | handoff-export-sample.md（无"已提交/已转派"，含来源与查询条件） |
| 用户补充保存与持久 | ✅ | 18/19 |
| 刷新恢复（两线程） | ✅ | 07/08/19 |
| 暂停/继续 | ✅ | 10/11 |
| 用户观察来源标记 | ✅ | 全程"（用户观察，未经系统验证）" |
| 日志有匹配+查询回显+截断字段+数据版本 | ✅ | 20-log-query.png |
| 旧四类查询不回归 | ✅ | 21–24 |
| 设置页五栏目/实验入口 | ✅（结构） | 25-settings.png |

## 6. 未执行项及原因

1. 日志五类中的"无匹配/范围错误/截断/证据冲突"未在浏览器逐个重走：live 回归 M22-LOG-01..04 已用真实模型+真实 runtime 覆盖并通过，LOG-05 live 失败已记 P1-1；浏览器补验了有匹配的 UI 呈现。
2. 复制按钮的剪贴板内容：headless 剪贴板读取被禁（NotAllowedError），以代码路径（`HandoffPanel.tsx` copy→`handoffToText`）与等价导出产物旁证。
3. 设置页配置编辑（草稿/发布/恢复）：本地 dev 无 D1 配置持久化（503），不在本次可执行范围；单测覆盖在（291 通过）。
4. 浏览器双击重复提交：以日志查询中观察到的 DUPLICATE_TOOL_CALL 拦截 + 单测幂等覆盖代替。
5. wrangler dev（8787，构建产物）端到端：本地 D1 无 schema 报 CONVERSATION_PERSISTENCE_UNAVAILABLE，改用 dev 服务器完成；构建产物本身经 `npm run build` 与 lint 验证。

## 7. 结论

**有阻塞问题（P1-1），不建议直接验收。** 静态验证全绿（291/2 skip、build、lint）；浏览器三条完整路径在真实模型下全部真实走通（含分支、暂停/继续、刷新恢复、交接生成/补充/导出、日志证据、旧能力）；但 live 回归 42 例仅 28 通过，M20/M21 全败的根因与浏览器复现的"生成交接单"话术失效为同一问题——真实模型下动作决策路由不可靠，且产品自身的提示话术与快捷按钮会把用户带进死路。是否通过提示词/路由修复闭环，或对 live 非确定性降级验收口径，请父代理决策。无 P0。
