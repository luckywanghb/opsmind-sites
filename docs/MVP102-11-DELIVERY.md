# MVP1.0.2 / MVP1.1 交付报告

日期：2026-09-08。本文归纳开发、独立测试、审查及私有发布证据。

## 当前结论

本轮实现和验收阻塞已闭合：后端配置独立验收 7/7、backend 最终复审和 UI 最终复审均通过；`FALLBACK` 已明确标为“预留/未启用”并锁定，不新增自动调用。整体 build 已通过，PM 主套件 88/88 通过，独立 UI 新增测试 7/7 通过。Sites 私有发布已成功，地址 https://opsmind.wanghb0108907915.chatgpt.site ，仍仅 owner 可访问。真实模型与浏览器覆盖局限见下文。

## 目标用户能力

已发布的 owner 工作区提供：

- 从首页六类 MVP1.0.2 场景入口选择工单、权限、故障、SOP、关联排查和边界用例。入口只填入示例 query，由用户提交真实 Agent 请求，再查看对应 Run 与证据；追问、未知记录、越权写入和无证据边界保持可解释的安全结果。
- 在 `/settings` 编辑知识文档、ModelTask 业务 Prompt 和 allowlisted DeepSeek 路由；保存带 revision 的草稿，按草稿或历史版本做一次 preview，发布或恢复不可变版本，并在 Run 中查看实际配置身份。
- 对同一输入做显式 A/B preview 比较；从已有 owner Run 建立改进样本，记录分类、预期结果和备注，之后将原始输入带回试验。schema、grounding 和只读工具合同仍是固定边界，页面不接受凭据或任意 provider URL。

这些能力已包含在发布产物中，但不将本地可控模型测试写成完整线上模型验收。`FALLBACK` 只是预留配置槽，已锁定且未启用；图不会静默重试或执行回退模型。

## 证据分层

1. **历史 MVP1.0.2 冻结基线。** 冻结提交 `0b90c678aaf193c5e903934170ba5253bc35139e` 的副本曾通过场景 7/7、parity 16/16、D1 组合 15/15、Worker HTTP 2/2、完整自动化 66/66、`tsc` 和 build。该结果只证明当时的冻结副本，不是当前共享工作树或本轮 MVP1.1 的全量结果，不能作为当前 release gate。
2. **SOP 输入合同修复。** 修复后的工具描述/校验定向测试 3/3，oxlint/oxfmt 通过。修复前的有界 DeepSeek SOP 样例是 `TOOL_SELECTION_REJECTED → TRANSFERRED`、零 evidence；修复后尚未重新调用 provider，因此不能声称 SOP live 通过。向 DeepSeek 发送内部 Prompt、tool schema 和诊断上下文的补充调用被 auto-review 拒绝，未产生新的 live 证据。
3. **MVP1.1 后端。** 独立 D1 验收 7/7：旧数据迁移、owner 隔离、draft/publish CAS、不可变版本与 restore、preview 快照持久化、知识/Prompt/route 注入、失败 Run provenance 和 feedback 均有覆盖。模型部分使用 `ControlledProvider`，不是 live model 验收；`0002_mushy_omega_flight.sql` 必须随部署按增量迁移应用。backend 最终复审确认相关阻塞已闭合。
4. **UI。** UI 最终复审确认此前 R1–R3 阻塞已闭合，`FALLBACK` 已显示“预留/未启用”并锁定。新增独立测试 `tests/independent/settings-acceptance.test.ts` 为 7/7；与相关 UI/场景合同测试合计命令为 22/22。覆盖真实 SSR MarkdownPreview、配置请求互斥与 loading、草稿响应保留、A/B 身份/失败重试、反馈隔离/复用、冲突 rebase 元数据和 Chrome 断点。该报告明确局限：没有挂载 `SettingsWorkspace` 做真实 DOM 输入/点击或延迟 fetch 顺序，没有 Chrome 截图/点击、真实 owner/API、live provider、Sites ingress 或 Worker build，因此不能把 7/7 当成完整浏览器验收。
5. **当前集成结果。** PM 主套件 88/88 通过；首次 sandbox 执行因 EPERM 未形成结果，获准后在隔离本地环境重跑成功。整体 build 已通过。计数口径是 88 项主套件 + 7 项新增独立 UI 测试 = 95 项；22/22 是独立 UI 与相关 UI/场景测试的汇总，不与 88/88 再相加。
6. **安全扫描。** 对 307 个源码/产物文件执行密钥泄漏扫描，0 命中。
7. **发布记录。** 产品源码 `4d652cae0b75d971afc1131ae9c134cfbe4ba66b` 已推送；Sites 版本 5、部署 `appgdep_6a9f86e3d80c8191a35a189ec97b967f` 于 2026-09-08 03:54:42 UTC 成功，env revision 1。产物包含 0000→0001→0002 迁移，未手动重置线上历史。Chrome 已实际加载首页场景入口和 `/settings`，配置 API 成功返回 revision 0、builtin-v1 与七份知识文档；未执行线上配置写入或模型请求，不能据此声称线上 preview 表读写/全部交互验收。

## 已闭合与未闭合

已闭合的是后端配置数据合同和隔离/并发/版本追溯的独立 7/7 证据，backend 与 UI 最终复审的阻塞项，整体 build，PM 主套件 88/88，新增独立 UI 7/7，以及 307 个源码/产物文件 0 命中的密钥扫描。`FALLBACK` 已明确预留未启用并锁定。MVP1.0.2 的只读工具、grounding、场景目录和 fail-closed 设计在历史冻结副本中有证据；历史 66/66 仍不能替代当前版本的主套件结果。

仍保留修复后 SOP 的真实 provider 验证缺口：补充诊断被自动审批拒绝，理由是向 DeepSeek 发送内部 Prompt、tool schema 和诊断上下文，未绕过。Chrome 发布后证据仅为实际页面及配置数据加载；独立 UI 的延迟 fetch、DOM 点击和完整线上配置/模型流覆盖局限仍然适用。
