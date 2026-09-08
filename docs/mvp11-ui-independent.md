# MVP1.1 UI 独立测试记录

日期：2026-09-08。角色：用户指定的 Independent Tester Luna Max；测试在当前 UI 冻结源上执行，只新增独立测试与本报告。没有修改产品代码、浏览器、provider、Secrets、Sites、共享 build 或 git 状态。

独立测试文件：[tests/independent/settings-acceptance.test.ts](/Users/hongbo/vscode/agent/opsmind-sites/tests/independent/settings-acceptance.test.ts)

## 执行结果

| 检查 | 结果 | 实际覆盖 |
| --- | ---: | --- |
| `node --import tsx --test tests/independent/settings-acceptance.test.ts` | 7/7 | 实际 SSR 的 MarkdownPreview、配置读取/写入互斥 wiring、保存响应保留本地草稿、A/B 状态身份与失败重试、反馈隔离/复用 wiring、FALLBACK 提示与 Chrome 断点、冲突 rebase 元数据 |
| `node --import tsx --test tests/independent/settings-acceptance.test.ts tests/ui/settings-state.test.ts tests/ui/config-client-contract.test.ts tests/ui/inspector-viewport.test.ts tests/ui/recovery-guards.test.ts tests/scenarios/catalog-contract.test.ts` | 22/22 | 独立测试加相关 UI、场景合同测试 |
| `npx oxlint tests/independent/settings-acceptance.test.ts` | 通过 | 独立测试 lint |
| `npx oxfmt --check tests/independent/settings-acceptance.test.ts` | 通过 | 独立测试格式 |

新增测试没有引入测试框架或运行时依赖。仓库没有 jsdom、Testing Library、Playwright、Puppeteer、React test renderer；测试使用现有 `react-dom/server` 对真实 `MarkdownPreview` 做 SSR，并读取冻结的 `SettingsWorkspace` handler/render wiring 来验证关键 guard。A/B 和冲突部分调用真实 `components/settings/state.ts` 导出的状态函数，保留每侧提交时的 input、sourceContext 和 draft revision。

## 验收覆盖

- 配置 GET 过期响应有 request token guard；save/publish/restore 在 config 读取期间拒绝启动，启动写请求会结束旧 GET 的 loading 状态，页脚与编辑控件使用同一 busy/loading 锁。写入响应通过 fingerprint 判断，保留请求期间产生的新草稿；dirty 刷新会提示先保存或放弃。
- A/B 每侧独立保存 running/succeeded/failed 状态。已成功的一侧在另一侧失败时仍保留 Run 和结果；失败侧重试沿用原 source、input、sourceContext 和 draft revision。比较响应逐侧更新状态，复用历史反馈只载入原 Run 输入并要求用户点击试验按钮。
- 新建反馈与历史样本编辑使用不同 change handler；编辑历史样本不会写入新建表单。FALLBACK 作为预留 profile 显示“当前未启用”，编辑入口锁定。
- revision 冲突的 rebase 状态验证为只替换 CAS revision/updatedAt，保留本地内容；已有 Chrome inspector 1280px helper 边界继续通过。
- 实际 SSR 验证了知识 Markdown 的标题、列表和行内 code，同时确认原始 HTML 以转义文本输出，不产生 `<script>` 节点。

## 局限与结论

本轮没有挂载 `SettingsWorkspace` 到 DOM，也没有模拟输入、点击或延迟 fetch 的真实 React 事件顺序。组件无法直接在 Node 测试中加载，因为项目通过 Vinext 提供 `next/link` 等运行时 shim，而仓库没有独立 DOM 测试依赖；新增测试因此把源代码 wiring 断言与真实状态函数分开记录，没有把它们称为浏览器验收。

没有执行 Chrome 截图/点击、真实 owner/API、live provider、Sites ingress、Secrets、Worker build 或全量 suite；Chrome 项目只在现有 1280px helper 断点上做了可运行边界检查。上述项目仍由 PM 的集成验收与发布记录负责。

在本轮实际执行范围内未发现新的 UI 阻塞项。结论仅覆盖上述独立状态与 SSR/wiring 检查，不能替代浏览器交互证据或真实接口/模型验证。
