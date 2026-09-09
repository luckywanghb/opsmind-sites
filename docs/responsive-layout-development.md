# 响应式布局开发记录

日期：2026-09-09

## 根因

- `SidebarProvider`、`SidebarInset` 内的 shell 和主区都只有 `min-height: 100svh`，顶部栏继续参与布局后使页面高度超过 viewport，子级 `overflow` 也就没有受限高度。
- 会话列表、对话区和 Inspector 没有明确声明各自的 flex 收缩边界；详情 body 虽然设置了 `overflow-y: auto`，祖先增长时仍会把滚动传给整页。
- 会话侧栏使用 `collapsible="none"`，因此窄屏不能进入 Sidebar 的 drawer 分支。

## 改动

- 为 OpsMind 页面增加局部 viewport shell：`SidebarProvider` 使用 `100svh`/`100dvh`，主 shell、workspace、conversation column、composer 和 Inspector 都使用 `min-height: 0` 与明确的 flex 收缩边界；未改全局 settings 页面滚动。
- 会话历史 content 成为独立滚动 owner，使用 `overscroll-behavior: contain`；窄屏侧栏改走现有 Sidebar drawer。
- 首页旧三条提问位置现在承载统一的输入示例轮播：保留旧常用问题，并把场景目录 query 按每组三条合并展示；自动淡出/淡入、悬停/焦点暂停、手动控制、区域键盘快捷键和 reduced-motion 均保留。点击只回填 composer。
- Inspector 外层固定在 workspace 高度内，长执行过程由 `opsmind-inspector__body` 内部滚动；移动 Sheet 同样限制为 viewport 高度并阻止边缘滚动带动页面。

## 验证

在项目根目录运行：

```text
npx tsc --noEmit --pretty false --incremental false
npx oxlint components/opsmind/ChatWorkspace.tsx components/opsmind/ConversationSidebar.tsx components/opsmind/RunInspector.tsx
npx oxfmt --check components/opsmind/ChatWorkspace.tsx components/opsmind/ConversationSidebar.tsx app/globals.css
node --import tsx --test tests/ui/basic-ui-fix.test.ts
node --import tsx --test tests/independent/basic-ui-acceptance.test.ts
node --import tsx --test tests/ui/inspector-viewport.test.ts
```

以上检查均通过。浏览器复测目标为 1440×900、1280×720、1024×600、768×1024、390×844，以及窄矮窗口和浏览器缩放；应分别确认 sidebar、conversation、Inspector 各自滚动，且 settings 页面仍可正常滚动。

## 本地接续

```text
cd /Users/hongbo/vscode/agent/opsmind-sites
VINEXT_NO_DEV_LOCK=1 npm run dev -- --hostname 127.0.0.1 --port 3010
```

Vinext 的 CLI 参数名是 `--hostname`；写成 `--host` 会被忽略并回退到 IPv6 localhost，导致 `127.0.0.1` 连接失败。本次改用上述命令后，监听为 `127.0.0.1:3010`；未登录访问两种地址均返回 307，按 Sites 插件官方 `/signin-with-chatgpt?return_to=/` 流程后首页、`/api/v1/threads?limit=50` 和 `/settings?tab=knowledge` 均返回 200。页面地址：`http://localhost:3010/`。测试可使用已有历史会话进入运行详情；场景目录中的示例仅填入输入框，不会自动发送，也没有新增生产 fixture 或后门。若 3000 端口的既有 Vinext 服务由 PM 管理，直接复用其地址即可。
