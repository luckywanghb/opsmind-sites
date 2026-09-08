# MVP1.0.2 / MVP1.1 执行契约

2026-09-08；用户已授权规划、分派并开始实现两个版本。PM负责集成/验收/发布；所有产品开发及修复Luna Max，独立Tester新上下文Luna Max，Reviewer Astra Low。

## 交付范围

MVP1.0.2：六类模拟场景（工单、权限、故障、SOP、关联排查、边界）及12—18个代表用例；现有四个只读工具，连贯模拟数据，示例只填输入，真实模型流程；不增加log_search或企业写入。

MVP1.1：owner知识编辑/预览/发布/恢复；节点业务Prompt草稿/试验/版本发布；白名单DeepSeek模型路由；Run固定关联配置版本；失败Run标记+预期结果样本；同输入用草稿或历史配置试验与比较。保持原schema/只读/grounding不可编辑，无任意provider URL或密钥管理页面，无自动优化或批量昂贵评测。

## 统一配置合同（backend开发者负责具体TS类型，必须先写文件供UI消费）

lib/config/contracts.ts 为前后端唯一类型来源。一个owner独立的不可变配置snapshot覆盖知识文档、每个ModelTask业务指令及CHEAP/STRONG/FALLBACK模型路由。初始读取未配置时返回内置版本。草稿保存带revision并发检查；publish保存不可变版本并原子更新active pointer；restore从已有版本生成新的发布，不修改旧snapshot。知识文本按纯文本/安全Markdown预览，不渲染未净化HTML。模型白名单沿用现有DeepSeek flash/pro，不接受凭据或任意URL。

建议API /api/v1/config：GET读取active/draft/versions/allowed models；PUT保存draft expectedRevision；POST actions publish/restore（versionId）；/api/v1/config/preview POST使用当前指定draft revision或versionId+message进行一次有界真实Agent试验，结果保存独立测试Run/线程并标记preview，绝不改active；GET返回或另设version读取endpoint给UI diff所需snapshot。

/api/v1/feedback：owner绑定已存在Run，记录classification/expectedResult/note，可更新；支持列表作为回归样本。正常API统一既有success/error envelope，失败不丢配置版本，不泄露外部owner记录；所有配置端点requireOwner，拒绝未登录/无效/过期revision。

正常chat开始时加载一次配置snapshot，全程不漂移，Run runtimeMetadata记configuration version+knowledge/prompt/model版本身份（统一snapshot id足够），preview与正常对话显式区分。原默认buildSiteRuntime同步接口保留供既有测试；增加async生产配置解析组合在路由边界。知识搜索通过defaultToolRegistrations({knowledgeDocuments?})注入，无另造检索栈。

## 文件所有权

Scenario developer：lib/agent/tools.ts、lib/scenarios/**、场景tests；负责为knowledgeDocuments注入导出接口，与backend协调后冻结tools。
Backend developer：lib/config/**、lib/server/config/**、db/schema.ts/drizzle/**、app/api/v1/config/**、feedback/**、chat/route.ts、lib/server/runtime.ts、必要model/graph/prompts/types集成、backend tests；不得改tools.ts，需协调场景developer。
UI developer：app/settings/**、components/settings/**、lib/config-client.ts、components/opsmind/ChatWorkspace.tsx/RunInspector.tsx、lib/ui-api.ts、app/globals.css、相关UI tests；使用contracts，配置API不可自行发明。场景目录由scenario产出UI消费，现有Chrome修复保留。

## 发布验收

先完成各自可运行实现；冻结后独立测试D1真实迁移、owner隔离、并发draft/publish、历史版本不可变、preview不污染active、修改知识与Prompt确实影响runtime、模型白名单、旧会话/证据不退化。针对性真实provider验收+构建；UI配置关键路径和Chrome详情回归。版本按完成度独立发布，不用页面占位声称配置功能完成。Sites原项目及owner-private范围不变。密钥不得输出或提交。

## 验收与发布记录

- MVP1.0.2 场景冻结后独立自动化 66/66、TypeScript/build 通过，证据见 mvp102-independent-test.md。真实 SOP 样例未成功，不能按全部 live 场景通过交付。
- SOP 模型可见工具输入合同缺口已由 Luna Max 修复，针对 parity 测试 19/19；修复后的真实 provider 验证未执行，补充调用被自动审批拒绝。原因与范围见 mvp102-sop-diagnosis.md。
- MVP1.1 的 UI/后端审查发现已由原 Luna Max 开发者修复，Astra Low 最终复审确认闭合。后端独立验收7/7；主套件88/88与新增独立UI7/7通过，整体build及最终tsc通过。
- 草稿 preview 已在 Agent 执行前持久化独立不可变快照，修改下一草稿后仍能按旧 ID 读取和重跑；不改变 active 或混入已发布列表。
- FALLBACK 目前不执行；UI已明确标预留未启用并锁定。在用户选择新增前，不实现额外调用，也不声称该路由已启用。
- 2026-09-08 已成功更新原 owner-private Sites，产品源码4d652cae0b75d971afc1131ae9c134cfbe4ba66b。Chrome实测首页与设置配置读取成功；完整线上配置写入/模型试验未实测。详见 MVP102-11-DELIVERY.md。
