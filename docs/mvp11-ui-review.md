# MVP1.1 UI 冻结审查

2026-09-08。角色：用户指定 Reviewer Astra Low；dispatch 请求 gpt-6-astra / low，不作实际模型身份自证。独立上下文、静态代码审查；仅写本报告。

结论：发现 4 项需要修复的问题，当前 UI 不宜按完整验收通过。未将仍在开发的 backend 实现列为最终缺陷。

## 1. [P1] 异步配置响应会静默覆盖新的本地编辑

位置：`components/settings/SettingsWorkspace.tsx:1312`、`:1346`；刷新路径 `:1180`、`:1644`。

保存按钮虽有 busy guard，知识、Prompt、模型编辑控件并未因请求进行中禁用。保存请求携带点击时草稿，返回后无条件 `setDraft(nextDraft)` 并重置 fingerprint。发布/恢复也有相同覆盖路径。最小复现：编辑 Prompt 为 A，点击保存并延迟响应；等待时继续改为 B；返回 A 的保存响应后，B 消失且页面显示“草稿已同步”。发布/恢复请求期间新增修改同样会消失。

“刷新配置”仅受 configLoading 限制：dirty 状态或写请求进行中仍可触发，GET 结果无条件覆盖本地草稿；慢 GET 还可能在成功写响应之后倒灌旧 revision。最小复现：未保存修改后点刷新，修改无提示消失；或保存期间刷新，让旧 GET 最后返回。

建议：写请求期间统一锁定编辑及刷新，或者用编辑 generation/request identity 保留请求后新增修改并拒绝过期读取。dirty 刷新必须明确处理保留/放弃，不能静默清空。补延迟响应测试，覆盖 save/publish/restore 与 GET 乱序。

## 2. [P2] A/B 第二次失败时丢失第一次已成功的结果

位置：`components/settings/SettingsWorkspace.tsx:1473`–`:1483`。

第一次成功仅存在局部变量 `first`，直到第二次成功才写入 state。最小复现：A 返回有效 preview Run，B 返回 503 或 revision conflict。页面只有错误提示，两边结果均为空，A 的 Run ID 和结果无法从此比较页面查看；再次点击会重新付费运行 A。

建议：为 A/B 分别保存请求快照、运行状态、结果及错误；A 完成即展示并保留，B 失败时允许明确重试 B。结果区域 `:927` 目前也仅显示截断版本和 JSON，没有 Run ID、draft revision 或结果所用输入；应展示完整可复制身份及提交时输入，使输入框/选择器随后修改不会误导结果归属。

## 3. [P2] 历史反馈样本没有复用到试验的路径

位置：`components/settings/SettingsWorkspace.tsx:1110`–`:1134`（历史样本分支），说明文案 `:966`。

页面宣称“之后可以从样本列表重新发起明确试验”，但每项样本只有“编辑”，没有读取原 Run 输入或转入试验的操作；ExperimentPanel 与 feedback 没有样本输入连接。最小复现：从 Run Inspector 创建一条反馈，进入历史样本，只能改分类和预期结果，无法以原始输入重试/比较配置。该缺口直接影响“失败 Run 样本复用”的验收。

建议：提供显式“用于试验”操作，按 owner 可读 Run 获取真实输入及必要 source context，填入试验并保留样本/原 Run 关联、预期结果；仍由用户点击运行。不得把 expectedResult 当成输入或真实模型输出。读取失败应显示错误。

## 4. [P2] 新建反馈与编辑历史反馈共用字段更新，容易改错记录

位置：`components/settings/SettingsWorkspace.tsx:1498`–`:1525`、`:1569`。

`beginEditFeedback` 同时填充新建表单和 editingFeedback；任何 `onFormChange` 同时修改两份状态。最小复现：编辑历史样本 A，再在仍可操作的“NEW SAMPLE”表单输入 Run B 及 B 的预期结果；Run ID 只更新新建表单，预期结果却同时写进 A 的 editingFeedback，此时点击 A 的“更新”会把 B 的预期结果保存到 A。取消编辑也不清除已填入的新建表单，操作语义混杂。

建议：新建与编辑表单使用独立 change handler/state，或编辑时仅展示一个明确标识目标 Run 的表单；提交等待时保护其目标和输入。增加 A/B 两个 Run 的交互测试，证明新建 B 不改变 A。

## 已检查的边界与局限

- 保存、发布、恢复请求均带 expectedRevision；失败 catch 不主动清空现有草稿；发布/恢复在 dirty 时阻止操作。服务端原子性、跨 owner 并发隔离待 backend 冻结审查。
- 预览调用真实 API；同输入比较在提交时从同一 compareMessage 构造两份请求，显式携带 draft revision 或 versionId。没有发现预制答案冒充模型结果。
- MarkdownPreview 仅生成 React 文本节点和固定标签，不使用原始 HTML 注入或可执行链接；本次未发现该组件的 HTML 注入路径。
- `/settings` 调用 requireChatGPTUser，实际只验证登录；数据访问仍须依赖 API requireOwner 和既有 owner-private 托管边界。没有据此声称 UI 自身完成 owner 授权，也未发现 UI 绕过数据 API 的路径。真实未登录/非 owner 测试未执行。
- Chrome inspector 的 JS 1280px 阈值与 CSS 对应边界、Sheet 互斥逻辑仍在；新增设置样式使用独立前缀。静态检查未发现断点退化，但不等于 Chrome 1280px 实测通过。
- 阅读已有 config-client contract 测试：覆盖版本拒绝、preview 标记、显式 revision 和 Run 配置身份；没有覆盖上述异步 UI 交互。未运行测试、共享 build、浏览器、provider、Secrets、Sites 或 git 操作。本报告为代码路径推演，复现步骤待独立 Tester 执行。

## 修复后复审（2026-09-08）

复审读取当前 SettingsWorkspace、state helper、ui-api、settings-state 测试及实现记录；未运行测试或浏览器。原第 3 项（反馈复用）和第 4 项（反馈状态串扰）静态闭合：已有 owner Run 输入读取、显式填入及独立编辑 handler；预期结果没有冒充输入。原第 1 项的写请求期间编辑覆盖已通过禁用控件处理；原第 2 项的“两侧已结束且一侧失败”已有成功结果保留，但相关修复仍有以下未关闭问题。当前仍不建议完整验收通过。

### R1 [P2] 刷新与发布交错后 configLoading 永远为 true

位置：`components/settings/SettingsWorkspace.tsx:1438`（GET finally 的 token guard）、`:1637`（publish 更新 token）、`:2337`（发布按钮未检查 configLoading）。

最小复现：读取初始配置成功且草稿 clean；点击刷新，延迟 GET；在页面底部点击仍启用的发布按钮。发布将 configRequestToken 增一，因此先前 GET 在成功及 finally 路径均被忽略；发布完成只清 busy，不清 configLoading。页面永久显示“正在读取 owner 配置”，刷新按钮也因 configLoading 被禁用。不能仅用 token 丢弃响应而遗漏请求状态收尾。

建议：GET 进行中禁用配置写操作并在 handler 检查，或由统一请求状态/当前请求所有权管理 loading，确保使 GET 失效的写路径终结其 loading。增加实际请求交错测试；目前 helper 测试仅验证数值相等，不能覆盖此状态机。

### R2 [P2] 单侧重试会悄悄改用新的草稿 revision

位置：`components/settings/state.ts:5`（CompareRunState 不保存 draftRevision/request）；`components/settings/SettingsWorkspace.tsx:1834`（重建 payload）、`:1714`（取当前 draft.revision）。

最小复现：以 r4 草稿执行 A/B，其中一侧失败；保存修改得到 r5；点击失败侧“重试”。原状态仅保存 source='draft' 与输入，重试借当前 buildPreviewRequest 发送 r5，已成功侧仍为 r4。结果不再对应原提交的两份配置。若有未保存修改，该路径还绕过首次比较对 dirty draft 的阻止。

建议：每侧保存完整提交请求（特别是 draftRevision），重试使用原请求；已失效 revision 应明确失败，或要求用户明确开启新的比较。两侧结果身份虽已可见，不能替代提交目标稳定性。另 allSettled 结束后才更新结果，A 已完成而 B 持续等待时仍不会立即展示 A；建议逐侧 settle 即更新。

### R3 [P2] revision 冲突后草稿在页面内无法恢复到可保存状态

位置：`components/settings/SettingsWorkspace.tsx:1453`（dirty 刷新一律拒绝）、`:1579`（保存失败仅提示）。

最小复现：两个页面均载入 r4；页面 A 保存为 r5；页面 B 有编辑并尝试保存，被服务器正确拒绝 stale revision。B 仍持有 r4，重试必然继续冲突；刷新被 dirty guard 拦住，而页面没有“放弃草稿”操作，尽管提示要求“先保存或放弃”。用户只能整页重载并丢失修改，无法通过页面处理本次并发冲突。

建议：提供明确的冲突恢复流程，可保留本地内容同时读取最新 revision 并让用户解决冲突，或提供明确可取消的“放弃并重新载入”操作；不能静默强制重试覆盖他人的修改。补跨页面 revision conflict 后的 UI 恢复测试。

测试局限补充：新增 settings-state.test.ts 的两项测试是纯 helper 断言，没有实际挂载组件、延迟 fetch、字段交互或请求完成顺序，故开发者报告 14/14 不能证明上述 UI 并发路径。FALLBACK 预留标签是独立用户决策事项，本次没有将其列入缺陷或关闭条件。

## 最终冻结复核（2026-09-08）

结论：本有界 UI 审查已发现的问题全部静态闭合；此次未发现新的可行动阻塞项。该结论只适用于当前代码复核，不替代独立浏览器、owner/API、真实模型及发布验收。

- R1 闭合：save/publish/restore handler 均先检查 configLoading，页脚按钮也在读取期间禁用；编辑使用包含读取/恢复状态的 configEditLocked。配置写请求启动还明确结束旧读取状态，原 GET/发布交错的永久加载路径已切断（SettingsWorkspace.tsx:1649、:1751、:1799、:2575、:2587）。
- R2 闭合：CompareRunState 保存每侧提交时 draftRevision；首次比较按请求保存该值，重试显式传递原 revision，buildPreviewRequest 优先使用传入值。每侧响应立即独立写入状态，另一侧失败/等待不清空成功结果（state.ts:13；SettingsWorkspace.tsx:1922、:2005、:2078）。原 revision 失效时由服务端拒绝，UI 不自动换用新草稿。
- R3 闭合：明确的冲突横幅提供“保留本地内容并载入最新 revision”和“放弃本地修改并重新载入”；恢复仅 GET 最新配置，保留路径只更新 CAS 元数据，随后仍需用户再次保存；失败保留本地内容。恢复期间编辑锁定（SettingsWorkspace.tsx:288、:1854；state.ts:50）。这不是自动字段合并；保留整份本地内容后用户再次保存可能替换服务端内容，现有流程保留显式选择及再次保存步骤。
- FALLBACK 已标注“预留，当前未启用”，下拉编辑禁用，附注说明运行时自动回退未启用；未看到 UI 将其宣称为可用自动回退（SettingsWorkspace.tsx:698、:719、:739）。
- 原反馈复用和反馈状态隔离闭合结论保持不变。原报告的发现及过程结论予以保留，以本节最终状态为准。

阅读实现记录所列 15/15 和 tsc 通过，但本审查未独立重跑，不能将其作为 Reviewer 亲自执行的证据。仍应由独立 Tester 验证延迟请求、真实交互和 Chrome 1280px 边界；未进行产品修改、测试、build、浏览器、provider、Secrets、Sites 或 git 操作。
