# MVP1.1 配置 UI 实现记录

日期：2026-09-08

## 已实现

- `/settings` 沿用首页 `requireChatGPTUser` owner 身份校验，页面分为知识内容、业务 Prompt、模型路由、配置试验和改进样本五个工作区。
- 知识文档编辑支持标题、系统 ID、文档类型、版本、状态和正文。正文以纯文本和有限 Markdown 预览，原始 HTML 作为文本处理，不通过 `dangerouslySetInnerHTML` 渲染。
- 草稿保存携带当前 `expectedRevision`，保存失败时保留页面修改；发布要求草稿已同步。历史发布版本显示 active 状态，恢复通过 `versionId` 生成新的发布，原快照不会在客户端被覆盖。发生 revision 冲突时，页面提供“保留本地内容并载入最新 revision”与“放弃本地修改并重新载入”两条明确路径，不会静默覆盖服务端修改。
- 业务 Prompt 仅编辑 `ModelTask` 对应指令，页面明确展示 schema、grounding 和工具白名单是固定合同。
- 模型路由仅使用 `lib/config/contracts.ts` 的 DeepSeek allowlist 与 CHEAP/STRONG/FALLBACK profile，不展示凭据或任意 provider URL。当前共享 `builtin-v2` 和新 owner 默认将三个模型槽位固定为 `deepseek-v4-pro`；`builtin-v1` 与已发布 owner 快照保留各自路由。FALLBACK 值保留在合同中，但运行时自动回退在 MVP1.1 预留、当前未启用，编辑入口锁定。
- 配置试验必须由用户点击触发，支持当前已保存草稿 revision 或历史 `versionId`。A/B 比较对同一输入分别触发两个独立 preview Run，结果展示服务端返回的 Run 和配置身份；两侧分别保存提交输入、source context、draft revision、运行状态和结果，单侧重试继续使用原提交 revision。
- Run Inspector 展示服务端返回的配置 snapshot/version 身份，并提供带 Run ID 的改进样本入口。样本页面支持分类、预期结果、备注的创建、列表和更新。
- 首页空会话增加 MVP1.0.2 六类场景入口。场景目录来自 `lib/scenarios`；按钮只填入目录中的 `query`，不会自动发送，也不携带预期答案。

## 独立审查修复

- 配置 GET 与保存、发布、恢复请求使用 request token；过期响应不会覆盖当前页面。dirty 草稿或进行中的配置写入会阻止刷新，配置写入时编辑控件锁定；如果请求期间仍产生本地修改，服务端响应只更新已保存基线并保留页面草稿。
- 配置 GET 进行中会锁定保存、发布、恢复和编辑控件；写请求在启动时使旧 GET 失效并结束读取状态，避免交错请求把页面留在永久加载。
- revision 冲突不会只留下“请放弃”提示：冲突横幅明确提供保留内容重置 CAS revision 或放弃内容重载两种恢复动作。保留路径只替换 draft 的 revision/updatedAt 元数据，内容仍由用户检查后再次保存。
- A/B 试验按配置侧保存 `running`、`succeeded`、`failed` 状态和提交时输入、source context 与草稿 revision。每侧完成即更新；单侧失败时成功侧的 Run、版本、revision 和结果仍可查看，失败侧可以单独重试且不会切换到后来编辑的草稿 revision。
- 历史反馈样本通过既有 owner-scoped Run 详情读取原始 `inputMessage` 与可复用的 channel/site context，点击“用于试验”只填入消息并展示样本关联，仍需用户点击试验按钮。
- 新建反馈与编辑反馈使用独立状态和 change handler；编辑请求期间两组控件锁定，历史样本的分类、预期结果和备注不会被新建表单串改。

## 客户端边界

`lib/config-client.ts` 只消费 `lib/config/contracts.ts` 的 camelCase wire contract：

- `GET/PUT/POST /api/v1/config`
- `GET /api/v1/config/versions/:versionId`
- `POST /api/v1/config/preview`
- `GET/POST /api/v1/feedback` 和 `PATCH /api/v1/feedback/:feedbackId`

响应 contract version、快照 schema、模型/profile/task、反馈分类和必要字段都会在客户端校验。接口错误或 schema 不匹配只显示失败状态，不把未完成请求显示成成功。

## 验证状态

- UI 相关文件的 `oxlint` 定向检查已通过。
- UI 相关文件的 `oxfmt --check` 已通过。
- `node --import tsx --test tests/ui/settings-state.test.ts tests/ui/config-client-contract.test.ts tests/ui/inspector-viewport.test.ts tests/ui/recovery-guards.test.ts tests/scenarios/catalog-contract.test.ts`：15/15 通过，覆盖配置请求过期与 dirty 刷新 guard、请求交错状态的恢复 helper、revision 冲突显式 rebase、A/B 单侧失败保留与原 draft revision、FALLBACK 未启用状态、配置 contract 版本拒绝、preview 标记拒绝、显式 draft revision、Run 配置身份、Chrome 1280px inspector 边界、恢复 guard 与场景 query 边界。
- 当前共享工作树的全量 `npx tsc --noEmit --pretty false` 已通过。Vinext build 和浏览器真实接口/模型验证由 PM 在集成冻结后统一执行。
- 场景入口与设置布局已做窄屏 CSS 路径自查：设置内容在 1040px 折叠为单列、760px 进入纵向编辑与底部动作栏；场景 query 及设置字段说明保持可读字号。未声称浏览器截图验证。
- 现有详情抽屉 breakpoint 继续使用 1280px 的 `use-inspector-viewport` 逻辑，未改动 Chrome 修复的互斥行为。
