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
