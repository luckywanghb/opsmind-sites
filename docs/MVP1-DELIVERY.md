# MVP1 交付报告

日期：2026-09-08

产品冻结：`910ffefa9fa3e7b79221f6e9b72ae02eb575f85c`

## 结论

开发与独立代码验证已完成，可进入真实联调。MVP1 尚未发布，也尚未完整完成；以下绿灯不能替代真实模型、托管入口和部署证据。

## 已有证据

- 独立最终重跑通过 `55/55`：API 7、parity 13、Node 组合 15、Worker HTTP 2、runtime failure trace 4、storage 10、UI recovery 4。
- `npx tsc --noEmit --pretty false --incremental false` 与 `npm run build` 均通过。构建包含 Vinext 客户端、服务端、RSC、SSR 和 API 路由产物。
- 两个 Worker HTTP 用例在隔离 Miniflare 中执行真实 `executeChat`、LangGraph、四个只读工具、D1 Run/Conversation 仓储，并通过后续请求读取持久化历史；provider 是测试专用结构化队列，因此 mock 测试不等于真实模型通过。
- 代码已覆盖自由提问、四个只读工具与知识检索、历史和逐 turn Run 关联、ASK_USER 后的多轮上下文与当前证据重新获取、真实安全 failure trace/known failed node，以及 owner 边界和 `user_id` 欺骗防护。C09 `log_search` 仍是已记录的能力缺口。
- Reviewer 在同一冻结点已关闭两个 scoped P2 UI 路径。父本机还观察到未登录 `401`、本地 sign-in cookie 后 `/threads` `200 []`、缺 provider key 的 chat `502` 且无 mock 答案；这些是本机补充检查，不是 hosted 证明。

## 联调与发布缺口

- 真实 DeepSeek 请求尚未执行。key 尚未提供/配置；被忽略的 `.dev.vars` 模板为空，Sites env entries 为空。必须验证真实成功、超时和结构化失败路径。
- 独立 Worker harness 未调用 built Vinext production route，也未验证真实 DeepSeek transport；Sites hosted owner-auth、匿名拒绝、伪造 ingress identity、private publication 和真实部署 query 仍待完成。
- Site 已注册，但当前没有 saved/deployed 版本。实际保存、发布和 URL 终态由父在最后工具证据中补记；本报告不编造发布成功。
- 全量 `oxlint .`、`oxfmt --check .` 仍会因未修改的通用 UI scaffold 和一项测试格式发现而退出 1；不扩大本次强制清理范围。依赖审查记录 5 个 high 条目、4 个依赖族的可达性判断，保留残余审查风险，不宣称 audit clean。

## 运行限制

中断的 `STARTED` 运行不会在 MVP1 自动恢复；已完成历史的持久化读取与安全失败 trace 已验证。5 个 high 依赖的可达性结论受当前功能路径限制，启用新路径时需复核。MVP1.1 的 Prompt、知识和模型配置功能不属于本次交付。

角色模型只记录 dispatch 请求值（Developer/Tester 为 `gpt-5.6-luna / max`，Reviewer 为 `gpt-6-astra / low`，Reporter 为 `gpt-5.6-luna / max`），不构成运行时实际模型身份证明。
