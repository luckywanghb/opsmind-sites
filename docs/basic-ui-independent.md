# 基础 UI 独立验收报告

日期：2026-09-08  
角色：Independent Tester（调度请求：`gpt-5.6-luna` / `max`）

## 结论

冻结版本通过本次可执行的独立验收。独立测试覆盖了首页设置入口、设置页导航与 `?tab` 深链、配置试验入口下线、Prompt 草稿生效文案，以及场景目录分组、轮换顺序、暂停条件、焦点/悬停处理和 reduced-motion 分支。

最终复测没有发现遗留的代码级缺陷。冻结前的中间态曾引用未定义的 `setScenarioInteracting`，使 TypeScript 检查失败；最终版本改为设置区原生 pointer/focus 监听，并已通过 TypeScript 与独立行为契约复测。

## 可执行证据

以下命令均在项目根目录 `/Users/hongbo/vscode/agent/opsmind-sites` 执行：

```text
node --import tsx --test tests/independent/basic-ui-acceptance.test.ts
7/7 passed

node --import tsx --test \
  tests/ui/basic-ui-fix.test.ts \
  tests/ui/settings-state.test.ts \
  tests/ui/config-client-contract.test.ts \
  tests/independent/settings-acceptance.test.ts \
  tests/scenarios/catalog-contract.test.ts \
  tests/independent/basic-ui-acceptance.test.ts
27/27 passed

npx oxlint tests/independent/basic-ui-acceptance.test.ts
passed

npx oxfmt --check tests/independent/basic-ui-acceptance.test.ts
passed

npx tsc --noEmit --pretty false
passed
```

`tests/independent/basic-ui-acceptance.test.ts` 使用真实的 `SettingsWorkspace` SSR 输出、TypeScript AST 结构检查和实际导入的 `SCENARIO_CATALOG`。因此它没有复制产品中的正则字符串断言：设置导航检查从组件渲染结果读取锚点；场景顺序由实际目录切片并验证轮换数学；源码结构检查只验证事件、状态和浏览器 API 的连接关系。

已核验的行为包括：

- 首页设置入口是原生 `<a>`，仅包含 `/settings?tab=knowledge`、`/settings?tab=prompts`、`/settings?tab=models`，且不依赖 `next/link`。
- 设置页 SSR 输出返回工作台锚点和四个 `?tab` 导航锚点。导航使用 `href` 作为浏览器回退；普通左键点击才阻止默认行为、切换本地 section 并 `history.replaceState`，修饰键点击保留浏览器行为。
- 设置页从 `window.location.search` 读取 `tab`，只接受 section 白名单，默认 section 是知识内容；`tab=experiments` 不属于白名单，也没有“用于试验”入口。
- 真实场景目录按每组三条切片，切片展开后保持目录原顺序；上一组/下一组按模运算循环。示例回调只接收 query，组件没有在该回调中自动提交消息。
- 场景 picker 将 pointer hover 和 focus 分开记录，并在 `pointerenter`、`pointerleave`、`focusin`、`focusout` 时更新对应状态；焦点仍在 picker 内部时不会因鼠标离开而解除焦点暂停。手动上一组/下一组绕过自动暂停守卫，自动轮换仍受 hover、focus、暂停和 reduced-motion 守卫控制。
- reduced-motion 分支直接切页，不创建淡出/淡入定时器；普通切换具有淡出、淡入状态和对应 CSS 覆盖。
- Prompt 编辑区说明保存只产生草稿，发布后才对后续请求生效。

## 局限

本次按任务范围没有操作 Chrome、Sites、发布流程、共享 build、D1、provider 或真实模型。独立测试没有 DOM/hydration 的浏览器执行环境，所以不能单独证明 Chrome 中点击后的真实跨页加载、未保存草稿在页面转换间的实际保留、定时器与焦点在真实渲染期间的交互，或 reduced-motion CSS 在浏览器中的最终视觉效果。这些仍由 PM 进行 Chrome 实际点击和发布前验收。
