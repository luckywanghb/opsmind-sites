# 响应式布局独立测试记录

日期：2026-09-09

## 测试边界

本记录只覆盖本地修改版 `http://localhost:3010/`。真实浏览器操作使用 Codex In-app Browser 的官方 CUA API，并通过 viewport 能力设置精确尺寸；没有启动任意 Playwright 进程，也没有访问线上 Site、发布、调用外部模型或写入真实 API。

Chrome extension 曾单独创建测试标签。服务尚未启动时该标签先得到 `net::ERR_CONNECTION_REFUSED`；服务在 3010 正常监听后再次导航时，Chrome extension 报 `net::ERR_BLOCKED_BY_CLIENT`，标签仍显示 Chrome 的连接错误页。没有绕过该阻断，也没有覆盖用户现有的生产标签。因此本文的浏览器实测证据来自本地 IAB；不能据此声称 Chrome extension 已通过。

本地 D1 没有历史会话，生产首页可见的是“还没有历史会话”，所以长历史和长运行详情使用明确标识的 [test-only fixture](../tests/fixtures/responsive-layout-fixture.html)。fixture 在 `127.0.0.1:3011` 单独提供合成的 84 条历史、46 组对话和 64 个详情节点；它不导入数据、不调用生产接口，只复用本地生产样式验证滚动边界。3010 服务保留供本地预览，3011 fixture 服务也保留供复核。

## 浏览器实测：production 首页

以下数字来自页面运行时的 `window.innerWidth/innerHeight`、元素 `getBoundingClientRect()`、`clientHeight/scrollHeight` 与实际滚轮操作，不是字符串匹配。

| viewport | 实测结果 |
| --- | --- |
| 1440×900 | `document`/`body` 均为 1440×900，无整页横向或纵向溢出；composer 底部为 900；桌面历史侧栏为 256px。 |
| 1280×720 | 页面宽度无溢出；conversation 为 `clientHeight=527 / scrollHeight=583`，composer 底部为 720。把滚轮放在 conversation 内后，`scrollTop` 从 0 变为 56.5，`document.scrollTop` 保持 0，说明对话区接管滚动。 |
| 1024×600 | 页面宽度无溢出；conversation 为 `407 / 566`，composer 底部为 600；详情 Sheet 未打开时没有遮罩。 |
| 768×1024 | `document`/`body` 宽度仍为 768，但发现顶栏内部横向溢出：`.opsmind-main` 为 `clientWidth=512 / scrollWidth=519`，`.opsmind-topbar__actions` 的右边界为 775.2。截图中设置入口逐字换行，右侧“运行详情”按钮被裁掉约 7px。 |
| 390×844 | 页面宽度无溢出；移动历史菜单可打开；carousel 高 322.3px，composer 底部为 844。历史 drawer 打开后遮罩覆盖 viewport，按 Escape 关闭后 drawer、遮罩和 body 锁定均清理。 |
| 640×480 | 页面宽度无溢出；移动菜单可见；carousel 宽 592px、位于 x=24 到 616，composer 底部为 480。conversation 为 `clientHeight=300 / scrollHeight=582`，短窗口仍可在对话区内滚动。 |

### 首页交互

- 点击一条示例问题后，production textarea 被填入完整 query；`turn-group` 数量仍为 0、pending 数量仍为 0、URL 不变，确认点击只回填、不发送。
- 自动轮换在第 6/7 组时点击“暂停自动轮换”，等待 6.9 秒后仍为第 6/7 组，`aria-pressed=true`。
- 轮播控制区域获得焦点后按 ArrowRight，组号从第 6/7 变为第 7/7，焦点仍在标为“示例问题轮播控制”的 toolbar。
- 当前浏览器 `matchMedia('(prefers-reduced-motion: reduce)').matches` 为 `false`。当前 CUA IAB 没有媒体偏好模拟能力，因此没有把默认环境伪称为 reduced-motion 运行时通过；reduced-motion 的源码与静态测试见后文。

## 浏览器实测：test-only 长内容 fixture

fixture 的六个目标 viewport 均保持 `document.scrollWidth === document.clientWidth`，且 `body.scrollTop` 为 0。各列的长内容确实产生了局部滚动：1440×900 时 history owner 为 `clientHeight=648 / scrollHeight=6113`，conversation 为 `707 / 9850`；1280、1024、768、390、640 也分别保持 conversation 的 `scrollHeight` 大于 `clientHeight`，composer 的底边始终与 viewport 底边重合。

在 1440×900 fixture 上进行真实滚轮验证：

- history 从 `scrollTop=0` 变为 2700，conversation 仍为 0，document 仍为 0；
- conversation 再从 0 变为 2700，history 保持 2700，document 仍为 0；
- 打开桌面长详情后，详情 body 为 `clientHeight=764 / scrollHeight=8496`，滚轮使其 `scrollTop` 从 0 变为 2700，document 仍为 0。

在 390×844 fixture 上，移动 history drawer 高 844，内容 owner 为 `clientHeight=740 / scrollHeight=5781`；真实滚轮后 drawer `scrollTop=2532`、document 仍为 0。详情 Sheet 高 844、宽 366.6，详情 body 为 `clientHeight=776 / scrollHeight=8496`；真实滚轮后 body `scrollTop=2532`、document 仍为 0。

在 640×480 fixture 上，conversation 为 `300 / 10748`，composer 输入框底边为 439.2；打开详情 Sheet 后 Sheet 为 420×480，详情 body 为 `412 / 8496`，滚轮后 body `scrollTop=3492`、document 仍为 0。输入框填入“640×480 仅填入，不提交”后值保留，fixture form 没有提交副作用。

## 边界与回归

production 详情 Sheet 在 390×844 打开后，切到 1280×720：Sheet 和 overlay 卸载，桌面 inspector 显示，body overflow 恢复为 visible；再切到 1279×720：Sheet 和 overlay 重新出现，body overflow 为 hidden。没有观察到 backdrop 或 inert 残留。768px 仍属于桌面侧栏阈值，767px 以下才显示移动菜单。

production 移动详情按钮在 390×844 的视觉图标可以点击并能打开 Sheet，但它没有可访问名称：DOM snapshot 只显示空名 button，`aria-label` 为 null；本次只能用 `.opsmind-inspector-toggle` 定位。该问题需要开发补充稳定的 aria-label，属于可交付前的可访问性缺陷。

settings 回归使用本地 `http://localhost:3010/settings?tab=knowledge`。在 390×844 的真实页面，`document.scrollWidth=543`、`clientWidth=390`；`.settings-nav` 和 `.settings-main` 的实际宽度约 542.8px，造成全局横向溢出。溢出元素是 settings grid 在 1040px 以下的横向 nav：子项使用 `min-width: max-content`，父 grid item 没有把最小宽度收紧。640×480 和 1024×600 的页面纵向滚动正常，未观察到额外横向宽度；390px 这一项仍是阻塞问题。该项不属于 OpsMind 首页局部滚动修复，不能用首页无横向溢出来抵销。

## 源检查与 build 状态

以下是本 tester 实际执行的源/静态检查，和浏览器滚动结果分开记录：

```text
npx tsc --noEmit --pretty false --incremental false                         PASS
npx oxlint components/opsmind/ChatWorkspace.tsx components/opsmind/ConversationSidebar.tsx components/opsmind/RunInspector.tsx PASS
npx oxfmt --check components/opsmind/ChatWorkspace.tsx components/opsmind/ConversationSidebar.tsx app/globals.css PASS
node --import tsx --test tests/ui/inspector-viewport.test.ts tests/ui/basic-ui-fix.test.ts tests/independent/basic-ui-acceptance.test.ts PASS (11 tests)
```

静态测试覆盖 1280 Sheet 判定、三条一组轮播、hover/focus 暂停、reduced-motion 分支和 settings anchor；它们不能替代本记录中的真实滚轮验证。`npm run build` 由 PM 在本轮交付前报告通过；tester 本轮没有重复构建，以免把生成目录变化混入仅测试/文档的文件范围。

## 初始实测待修复项（修复前）

1. `P1/P2`：production 768×1024 顶栏 actions 超出主区，设置入口逐字换行且“运行详情”按钮被裁切；请开发在该断点收紧/折叠顶栏操作后重新实测。
2. `P1/P2`：settings 390×844 全局 `scrollWidth=543`；请把横向滚动限制在 settings nav 或收紧 grid item 的最小宽度。
3. `P2`：production 移动“运行详情”按钮缺少 aria-label，屏幕阅读器无法以名称发现；补标签后复测 390×844 与 640×480。

以上三项均来自本地修改版的浏览器实测或可访问性树；没有把线上页面或源字符串检查当作修复证据。

## 修复后定向复测状态

PM 已冻结三项对应修复：768–1023px 顶栏操作收紧、settings 小宽度布局收紧、移动运行详情按钮增加“打开运行详情/关闭运行详情” aria-label。本 tester 只检查到这些源码改动已落盘，没有把源检查当作浏览器通过证据。

原计划在修复后只定向复测 768×1024 首页顶栏、390×844 settings 横向边界、390×844 首页详情 toggle。执行 `cua.getState()` 时官方 CUA 返回“Mac is locked and automatic unlock could not unlock it”，因此本轮无法取得浏览器页面或重新设置 viewport，也没有绕过锁屏或改用自动化替代。上述三项修复后的运行时结果保持未验证；viewport 在此前完整测试结束时已 reset 到 1280×720。请在解锁 Mac 后从本地 `http://localhost:3010/` 重新运行这三个定向场景。

随后 Mac 已解锁，Chrome CUA 能读取标签列表并创建独立测试标签，但导航本地 3010 时页面的 AX 状态为“localhost 已被屏蔽 / ERR_BLOCKED_BY_CLIENT”（地址栏落在本地登录回跳页，仍是 Chrome 错误页）。没有重试绕过客户端策略，也没有触碰用户标签或改用其他自动化后端。因此 768 顶栏、390 settings 和 390/640 详情 toggle 的修复后运行时结果仍未验证；本次结束前已调用 viewport `reset()`。

本次继续复测时，当前官方 browser-client 会话只发现 Chrome；上一轮成功使用的 IAB `id=2` 不在当前会话的可用浏览器列表中，无法按官方 API 重新绑定。Chrome 连接及本地导航的 `ERR_BLOCKED_BY_CLIENT` 仍按原样保留，未以其他底层自动化替代 IAB 证据。

服务随后已修复为显式绑定 `127.0.0.1:3010`，但在本次复测会话中 `agent.browsers.list()` 仍只返回 Chrome，调用 `get("iab")` 仍为 `Browser is not available: iab`。因此即使本地服务已可响应，用户已打开的 IAB 也未被当前官方 browser-client 暴露；三项修复后运行时结果继续保持未验证，没有把 Chrome 标签或源检查计作 IAB 通过。

按 PM 授权又使用官方 CUA Chrome 独立标签访问 `http://127.0.0.1:3010/`；AX 状态仍为“127.0.0.1 已被屏蔽 / ERR_BLOCKED_BY_CLIENT”，地址实际回到本地登录回跳路径的 Chrome 错误页。该测试标签随后已关闭，viewport override 已 reset。由于 IAB 未暴露且 Chrome 客户端仍拦截，最后三项不能提供修复后的真实浏览器通过证据。

## PM 主线程 IAB 补证（非本 tester 亲自执行）

PM 在主线程通过官方 CUA 创建 IAB `browser2/tab5`，并已 reset viewport；以下只作为 PM 提供的运行时补证，不计作本 tester 的浏览器操作，也不计作 Chrome extension 通过：

- 768×1024 首页：`document` 宽度为 768，`.opsmind-main` 为 `clientWidth=512 / scrollWidth=512`，顶栏 actions 右边界为 `754.406 < 768`，未见顶栏裁切或内部横向溢出。
- 390×844 首页：通过可访问名称 `打开运行详情` 定位并点击，出现 Sheet 且关闭控件名称为 `关闭运行详情`；关闭后可再次打开。
- 640×480 首页：同样可通过 `打开运行详情` 打开和关闭 Sheet。
- 390×844 settings：空配置状态下 `document`、`body`、`.settings-main`、`.settings-nav` 均为 390px；异步配置 API 失败，页面显示“配置暂不可用”，所以加载完整配置后的宽度仍待本地 D1 修复后补测。

### PM 最终完整配置态补证

本段为 PM 主线程通过官方 CUA IAB 执行并提供的结果，非本 tester 亲自执行，亦非 Chrome extension 通过。测试地址为 `http://127.0.0.1:3010/settings?tab=knowledge`。本地 D1 恢复后，页面实际加载 7 份文档、revision 0、active `builtin-v2`，K001 编辑正文及预览/版本均可见，确认不是“配置暂不可用”错误态。

390×844 下，viewport 宽度为 390，document、body、settings main 宽度均为 390，页面 scrollHeight 为 2328。真实滚轮两页后 document.scrollTop 从 0 变为 1484，scrollWidth 仍为 390，证明完整配置内容无全局横向溢出且纵向页面滚动正常。测试结束已 reset viewport。

三项追加修复的定向运行时证据现已齐备：768px 首页顶栏、390/640px 详情可访问名称与开关、390px settings 完整配置态均由 PM 官方 IAB 补验。产品源码未再变化，沿用已有 build 与 11 项 UI 检查通过结果。首轮独立 IAB、test-only fixture 长内容、Chrome 客户端阻断与 reduced-motion 仅静态验证的边界不变。
