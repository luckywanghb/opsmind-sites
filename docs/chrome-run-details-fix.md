# Chrome 宽屏运行详情修复

日期：2026-09-08

## 根因证据

`ChatWorkspace` 为同一个 `inspectorOpen` 同时渲染了桌面 `RunInspector` 和
移动端 `Sheet`。桌面布局使用 `@media (min-width: 1280px)` 显示流式
inspector，并对 `.opsmind-inspector-sheet` 使用 `display: none` 隐藏
Sheet popup；但 `SheetContent` 的 portal backdrop 是兄弟节点，仍以
`position: fixed; inset: 0; z-index: 50` 留在页面上。Chrome 宽屏因此出现
可见的全屏 `sheet-overlay` 和隐藏的 `sheet-content`：桌面详情实际已渲染，
却被遮罩与 `backdrop-filter` 覆盖，用户看到整页模糊且无法查看详情。

这也解释了窄视口的差异：popup 没有命中宽屏隐藏规则时，详情位于 backdrop
之上，可以正常显示。

## 最小修复

- 新增 `useIsDesktopInspectorViewport`，使用与 CSS 完全相同的 1280px
  `matchMedia` 断点，并监听断点变化。
- `Sheet` 的受控 `open` 现在是 `inspectorOpen && !isDesktopViewport`。
  宽屏只保留流式桌面 inspector；窄屏继续使用 modal Sheet。
- 窄屏切换到宽屏时，Base UI 收到 `open=false`，可以完成 popup 的关闭、
  focus 恢复、滚动锁和 inert/ARIA 清理；回到窄屏时若详情仍处于打开状态，
  Sheet 会重新打开。

## 定向验证

```text
npx tsx --test tests/ui/inspector-viewport.test.ts
npx tsc --noEmit --pretty false --incremental false
npx oxlint hooks/use-inspector-viewport.ts components/opsmind/ChatWorkspace.tsx tests/ui/inspector-viewport.test.ts
npx oxfmt --check hooks/use-inspector-viewport.ts components/opsmind/ChatWorkspace.tsx tests/ui/inspector-viewport.test.ts docs/chrome-run-details-fix.md
```

本修复不包含 Sites 注册、发布或浏览器控制；这些由 Site-owning parent agent
完成。

## 发布与Chrome实际验收补记（2026-09-08）

- 产品冻结 a220cbf8e991a92cffb4bc86a40e04058a8e4f97；Sites版本4私有部署 succeeded。
- deployment_id: appgdep_6a9f7191af448191abbe0ca526784024
- URL: https://opsmind.wanghb0108907915.chatgpt.site
- 原账号恢复后发布成功。曾遇浏览器工具额度拒绝；用户要求继续后相同工具重试成功，无绕过。
- Chrome线上原1728宽窗口：加载历史会话后查看运行详情，详情可见，sheet-overlay数量0；截图确认无全屏模糊。
- 临时1000x800窗口：详情以抽屉展示，关闭按钮与Escape均可关闭，焦点返回查看运行详情。
- 抽屉打开时恢复原窗口：overlay数量0、桌面详情可见，窗口覆盖已reset。
- 本轮复用已存历史记录，不额外发送模型请求；不把本次UI验证当成新模型回归。
