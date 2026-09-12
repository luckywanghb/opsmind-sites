# TASK-MVP2-01 — MVP2.0 分步 SOP 排查（开发任务卡）

Status: 待开发。Owner: 开发子代理（kimi-for-coding, high）。集成: 父代理。依赖: 无（MVP2 首版）。上游约束: TASK-MVP2-000-overview.md。

## 版本目标

在现有 Sites、真实模型、只读工具、证据约束和历史持久化基础上，选择 2–3 个 SOP 场景，实现"识别问题 → 给出当前步骤 → 记录用户观察 → 判断下一步 → 确认解决或形成未解决摘要"的完整多轮流程。首版保持只读：由用户执行检查并反馈结果，Agent 不替用户执行修复。

## 必须实现的完整路径

1. 正常解决：用户逐步执行并反馈，Agent 推进到末步，用户确认解决 → 会话状态 RESOLVED。
2. 异常分支：某步观察命中分支条件（如"执行后报错仍在"），Agent 进入对应分支步骤而非线性下一步。
3. 无法执行后结束：用户表示无法操作/反复无效，达到步数或重试上限 → Agent 给出未解决摘要（已查事实、已做步骤、观察记录、未知项、建议下一步），会话状态 UNRESOLVED 退出，不宣称已解决。
4. 暂停与继续：用户中途暂停，之后（含刷新页面、离开再回来）可接续，不重复推进已确认步骤。
5. 中途换问题：用户明确切换到新问题，当前排查安全中止（保留记录），不串扰新问题。

## 设计要点（逐条落实）

- 排查会话状态机：建议状态 ACTIVE / AWAITING_OBSERVATION / PAUSED / RESOLVED / EXITED_UNRESOLVED（可细化，但终态语义必须区分"用户确认解决"与"模型回答结束"）。字段至少含：sessionId、threadId、sopDocumentId、sopVersion、currentStepId、status、steps 执行记录（每步：stepId、呈现时间、用户观察、来源标记、结果）、unknowns、revision、timestamps。
- 持久化：排查状态必须落在会话 checkpoint（复用 `conversation_checkpoints` 与 `RecentCheckpoint` 契约扩展），刷新/重进可恢复；不得只从聊天历史文本推断进度。如需新列/新表，走 `db/schema.ts` + `npm run db:generate` 生成迁移，禁止运行时 DDL。
- 结构化 SOP 内容：新建受版本管理的 SOP 步骤定义（建议 `lib/sop/` 新模块），每个 SOP 含：适用问题描述、步骤列表（指令、预期观察、分支条件、下一步映射）、上限（最大步数/单步最大重试）、版本号。与现有 `DEFAULT_KNOWLEDGE_DOCUMENTS` 的关系：知识文档保留给 knowledge_search 检索引用；结构化步骤是执行依据，两者通过 documentId+version 关联，排查中锁定版本。
- 模型职责边界：理解问题、匹配 SOP、解读用户观察、判断下一步/分支/结束由模型完成（真实结构化调用，新增 ModelTask 如 `SOP_STEP_DECISION` 或扩展 ACTION_DECISION 上下文）；代码负责状态机校验、步数上限、持久化、证据绑定、UI 投影。禁止用关键词匹配把固定问法映射到固定步骤（No case-phrase branching）。
- 证据与观察分离：工具结果走现有 evidence 体系；用户观察进入 steps 记录并带 `source: USER_OBSERVATION` 类标记，回答中引用时措辞不得把用户陈述写成系统已验证事实。
- 重复提交保护：同一观察的重复提交（双击、重试）不重复推进步骤；复用现有 requestId 幂等机制 + UI 提交中禁用。
- 旧能力共存：排查会话激活时，用户仍可进行普通查询；CONTINUE_CASE / CONFIRM_RESOLVED 已有请求类型应被真正使用；工单/权限/事件/知识查询行为不回归。
- UI（components/opsmind/ChatWorkspace.tsx 为主）：对话内展示当前步骤卡片（步骤序号/总数、指令、预期观察）、观察反馈入口（文本 + 快捷反馈如"已完成/无效/无法执行"）、会话状态徽标（进行中/已暂停/已解决/未解决结束）、暂停与继续按钮；RunInspector 中排查相关节点可见。遵循现有视觉方向（近白内容、冷灰导航、单一蓝色强调、中文文案、克制动效）。
- API 投影：线程/会话投影携带排查会话摘要供前端恢复与展示；不泄露内部敏感字段；保持 app/api/v1 既有响应契约风格。

## 建议 SOP 场景（2–3 个，合成数据）

1. 工单长时间停留审批中（关联现有 SYNTHETIC_WORK_ORDERS / 审批类知识）：检查审批人、催办、权限、升级分支。
2. 设备台账导出失败或无权限（关联 K002/K003）：权限核验 → 申请流程 → 导出参数检查。
3. 故障申报后处理停滞（关联 incident/工单联动）：状态核验 → 处理人确认 → 升级或交接分支。

场景须与现有合成数据（工单/权限/事件 ID）真实关联，演示时工具查询与 SOP 步骤能互相印证。

## 测试要求（随代码同交）

- 单元测试：状态机迁移（含非法迁移拒绝）、checkpoint 序列化/恢复往返、分支判断、步数上限退出、重复观察幂等、版本锁定。
- 回归用例：新增 MVP2.0 用例（三条完整路径 + 中途换问题 + 刷新恢复语义）入新版回归集（如 `evals/regression-v2.json`，含既有 v1 全部用例）， loader/assertions 需要的最小扩展随代码交付。
- 验证命令：`npx vitest run` 全绿；`npm run build` 通过；`npm run lint` 不引入新错误。真实模型回归由独立测试阶段执行，开发阶段不伪造通过率。

## 写范围

lib/agent/**、lib/sop/**（新建）、lib/server/**、app/api/**、components/opsmind/**、db/schema.ts、drizzle/（生成迁移）、tests/**、evals/**、docs/TASK-MVP2-01-*.md（交付记录）。禁止：.openai/**、Sites 发布、git push、修改 AGENTS.md。

## 交付物

1. 上述代码与迁移、测试；2. 交付记录 docs/TASK-MVP2-01-DELIVERY.md（实现清单、偏离说明、已跑验证命令及结果、遗留限制）；3. 最终答复中列出全部变更文件路径。
