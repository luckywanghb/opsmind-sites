# 响应式布局独立审查

日期：2026-09-09。角色：独立 reviewer；dispatch 请求 Astra / low。此记录不声称运行时模型证明。

## 当前结论

源审通过，用户已授权最终测试并发布。独立 tester 首轮 IAB 六尺寸及 fixture 长内容滚动证据有效；PM 主线程官方 IAB 已补验 768px 顶栏和 390/640px 详情按钮，关闭这两项。PM 已补验 390px settings 完整配置态无横向溢出且纵向滚动正常，三项追加缺陷全部关闭；本轮响应式修改通过最终审查，可由 PM 按用户授权发布。审查仅覆盖本轮 globals.css、ChatWorkspace.tsx、ConversationSidebar.tsx 及其直接依赖，不扩大产品范围。以下保留各阶段审查记录，以最新结论为准。

## 源审结果

- Provider 使用局部 svh/dvh viewport 限高，shell/main/workspace/conversation column 的 min-height:0 与 overflow:hidden 构成可收缩链。conversation 与 Inspector body 各自 overflow-y:auto/overscroll-behavior:contain，composer 与 Inspector header 不收缩，方向正确。
- sidebar 改 offcanvas 后复用既有桌面 fixed 容器及移动 Sheet。历史 content 显式 min-height:0、overflow-y:auto、overscroll-behavior:contain；需浏览器确认真实长列表滚动及移动 drawer 的 viewport 行为。
- 首页旧静态三问与下方大卡片合并为单一三问一组轮播；点击只回填并聚焦 composer。手动上一组/下一组、暂停、区域快捷键、hover/focus 暂停及 reduced-motion 逻辑保留；快捷键忽略子按钮事件，避免吞掉按钮原生 Space 行为。
- 改动没有给 body 添加 overflow 锁；settings 不引用 opsmind-provider/shell/main，未见设置页限高污染。
- Inspector 的 1280px JS 条件分支及既有 Sheet/Portal 逻辑未被本轮修改。CSS 层面正确不足以证明 Chrome resize 后没有 backdrop/inert 残留，最终结论必须以真实浏览器验证为准。

## 修复请求

1. globals.css 的 `.opsmind-sidebar [data-sidebar='sidebar-inner']` 未匹配实际 DOM；sidebar.tsx 使用 `data-slot='sidebar-inner'`。请修正属性选择器使收缩约束生效。
2. 新轮播列表固定 `aria-live="polite"`，自动播放会周期性播报三道问题。请自动播放时显式 `aria-live="off"`，暂停或用户交互时可 `polite`；显式 off 也用于覆盖外层 conversation 的 polite live region。

两项现已完成并经 reviewer 源审关闭：选择器使用 data-slot；scenarioAutoPlaying 综合暂停、reduced-motion、hover/focus、页数条件，自动播放时 aria-live=off，其他情况 polite。reviewer 未编辑产品代码。

## 验证边界

本 reviewer 做了 diff 与依赖源审，未运行浏览器、Sites、API、Git 变更或产品测试。开发记录中的编译/测试结果仅为开发自报，不替代独立测试。最终需补充独立测试报告路径、关键 viewport/scroll/resize/Chrome 证据与两项修复复核后更新签核结论。

## 当前浏览器证据边界

PM 已告知独立 tester 使用官方 IAB 做本地实测；Chrome localhost 被客户端阻断，因此不能声称 Chrome 通过。六尺寸与桌面三滚动区域的中间结果良好，但最终签核仍等待 tester 完整落盘报告。发布与线上验证不在本轮范围。

## 独立测试首轮复核

已读取 [responsive-layout-test.md](responsive-layout-test.md)。首轮真实 IAB 测试发现三个交付前问题，维持暂不通过：768px 顶栏操作右侧约 7px 裁切、390px settings 页面 scrollWidth=543、移动运行详情按钮没有可访问名称。PM 已将修复交给开发；修复后需定向复测这三项。

测试报告明确区分 production 首页与 test-only fixture：生产首页没有历史数据，长历史/长对话/长详情滚动证据来自合成 fixture 复用生产样式，不能声称已验证真实运行长记录。IAB 下生产 Inspector 390→1280→1279 的 Sheet/overlay 与 body 锁清理符合预期；不能推导 Chrome extension 通过。reduced-motion 仅源码和静态检查，未运行时模拟。

## 最终复核（本地）

三项追加修复源码复核通过：768–1023px 使用紧凑图标操作且保留可访问名称；详情 toggle 按状态提供“打开运行详情/关闭运行详情” aria-label；settings nav 的 min-width:0 允许其内部横向 overflow owner 收缩。没有发现需进一步修改的源审问题。

独立 tester 的最终报告说明，修复后官方 CUA 返回“Mac is locked and automatic unlock could not unlock it”，未能执行三个定向浏览器场景。reviewer 据此保留运行时验收，不把源码通过或开发静态检查当作浏览器通过。解锁后仅需复测：768×1024 首页顶栏不裁切；390×844 settings 无全局横向溢出；390×844（及需要时640×480）详情按钮可按名称定位并正常打开/关闭。

本轮结果为：本地代码可供查看，源审通过；完整独立运行时验收待上述三项复测。已有首轮 IAB 与 fixture 滚动证据有效，Chrome extension、reduced-motion 运行时及真实长记录仍遵守前述边界。没有发布、没有线上验证。

## 恢复验收后的当前结论

用户随后要求最终测试并发布；这改变了发布授权，未改变测试结果。产品源码未变，沿用已通过的源审与 PM build，不重复全量源码审查。

已复核独立测试报告最新追加：Mac 解锁后官方 browser-client 只暴露 Chrome，IAB 无法绑定；localhost 与显式 127.0.0.1 的本地页面均返回 ERR_BLOCKED_BY_CLIENT。三项修复后的运行时结果仍未验证。此次阻碍已从锁屏变为浏览器可用性/客户端访问阻断，不能继续仅以“等待解锁”描述。

最终验收仍保留：不得把已授权发布、源审通过或 build 通过表述为最后三项浏览器通过。reviewer 未执行发布；须由 PM 根据真实缺项处理交付状态。

## 最终发布审查补证（阶段记录）

本 reviewer 重新读取当前三个产品文件的 diff、Sidebar 直接依赖及开发/独测记录，没有发现新增源审问题。PM build 与 11 项 UI 检查沿用既有结果，不重复运行。

已接受测试文档中的 PM 主线程官方 IAB 补证：768×1024 的 main clientWidth/scrollWidth 均为 512、actions 右边界 754.406 小于 viewport 768；390×844 与 640×480 的详情按钮可按“打开运行详情”名称定位并完成开关。因此对应两项缺陷关闭。

390×844 settings 空配置态宽度为 390，但异步配置 API 失败，尚不足以关闭完整配置态的横向溢出回归。待 PM 恢复本地 D1 并提供加载完成后的宽度与页面滚动证据，再作最终签核。本 reviewer 未操作浏览器、产品源码、Sites 或 Git；PM 补证不冒充独立 tester 亲自执行。Chrome extension 仍未通过，长记录仍为 test-only fixture，reduced-motion 仍仅源码/静态检查。

## 最终签核：通过，可发布

PM 最终通过官方 CUA IAB 在 `http://127.0.0.1:3010/settings?tab=knowledge` 补测完整配置态：实际加载 7 份文档、revision 0、active `builtin-v2`，K001 编辑正文及预览/版本可见，排除错误空态。390×844 下 document/body/main 宽度均为 390，页面 scrollHeight 为 2328；真实滚轮两页后 document.scrollTop 从 0 增至 1484，scrollWidth 保持 390，viewport 已 reset。reviewer 据此关闭最后一项 settings 横向溢出回归。

源审、首轮独立 IAB 六尺寸与合成长内容滚动验证、PM 三项定向 IAB 补验共同支持本次响应式变更发布。产品源码未再变化，沿用 PM build 与已记录的 11 项 UI 检查通过结果。用户已授权最终测试并发布；本 reviewer 签核通过，可由 PM 执行发布。

此结论不声称 Chrome extension 通过、真实历史长记录通过或 reduced-motion 运行时模拟通过；长内容来自 test-only fixture，最后三项来自 PM 官方 IAB 补证。reviewer 仅做源审、证据复核和文档更新，未执行产品修改、Git 变更、发布或线上验证。部署成功及线上状态须由 PM 发布后另行确认。
