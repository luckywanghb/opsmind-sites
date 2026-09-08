# 基础 UI 修复冻结报告

日期：2026-09-08

## 修复范围

- 首页设置入口改为三个可见的原生跨页入口：知识配置、Prompt 配置、模型设置；每个入口带 `settings?tab=` 深链。
- 设置页返回工作台和子导航使用原生锚点作为浏览器回退。已水合时子导航拦截默认跳转，只切换本地 section 并更新 URL，因此切换页面不会丢失未保存草稿；未水合时仍可由浏览器完成跨页导航。
- 设置页默认显示知识内容。配置试验从主导航移除，反馈样本保留用于记录与编辑，但移除“用于试验”入口；实验相关后端与客户端合同未删除。页面说明实验功能暂缓开放。
- 首页场景按每组三条轮换，支持上一组、下一组和暂停；自动轮换在悬停或焦点进入示例区时暂停。示例按钮只填入输入框，不自动发送，轮换不会重置输入框或焦点。系统设置 `prefers-reduced-motion: reduce` 时不自动轮换且手动切换不播放过渡动画。
- 基础配置文案改为说明知识内容、业务 Prompt、模型路由的保存草稿和发布生效关系，去掉基础页面对暂缓试验的操作引导。

## 根因定位

PM 的 Chrome 复现显示：从首页点击“设置”时链接获得焦点，但 URL 保持 `/`、可访问性树没有变化；直接打开 `/settings` 后配置接口正常，设置页内部的业务 Prompt 子导航可以切换并显示节点编辑器。源码中的首页入口和设置返回原先使用 `next/link`，因此本次跨页入口改为原生 `<a href>`，绕过当前 Vinext 客户端导航未提交页面转换的问题。设置内部导航保留客户端状态切换并补充 URL 回退，不以全页刷新替代已有草稿保护。

## 定向验证

- `npx oxlint components/opsmind/ChatWorkspace.tsx components/settings/SettingsWorkspace.tsx app/globals.css`：通过。
- `npx oxfmt --check components/opsmind/ChatWorkspace.tsx components/settings/SettingsWorkspace.tsx app/globals.css`：通过。
- `npx tsc --noEmit --pretty false`：当前共享工作树被另一代理新增的未跟踪 `tests/independent/basic-ui-acceptance.test.ts:164` 类型错误阻断；本次改动涉及的源文件未产生错误。
- `node --import tsx --test tests/ui/basic-ui-fix.test.ts`：3/3 通过。
- `node --import tsx --test tests/ui/settings-state.test.ts tests/ui/config-client-contract.test.ts tests/independent/settings-acceptance.test.ts tests/scenarios/catalog-contract.test.ts`：17/17 通过。

本次未运行共享生产 build，未操作 Sites、浏览器或发布流程；由 PM 负责集成后的线上/Chrome 验收和发布。
