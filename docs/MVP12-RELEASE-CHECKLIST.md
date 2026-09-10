# MVP1.2 发布交接清单

本清单用于 GitHub 推送后，由具有原 Sites 项目权限的账号执行发版。用户在 2026-09-11 最新授权“不用测试直接发布”，不再要求新增测试；必要构建仍需完成。当前账号实查原项目返回 `Sites project not found`，尚未执行 Sites 保存版本或部署。不得因此改访问权限或另建替代站点。

## 发布对象

- 仓库：https://github.com/luckywanghb/opsmind-sites
- 分支：`main`
- 本地目录：`/Users/hongbo/vscode/agent/opsmind-sites`
- Sites 项目：`appgprj_6a9ecfb4adac8191852e12eb0e4fc088`
- 现有站点：https://opsmind.wanghb0108907915.chatgpt.site
- 绑定：D1 `DB`，无 R2；沿用 `.openai/hosting.json`，不要创建替代项目。
- 精确提交：以本轮最终交付说明及 `git rev-parse HEAD` 的完整 SHA 为准；须与推送后的 `origin/main` 和归档源码一致，不能把旧版本清单的 SHA 用于本版。

## 本版内容

MVP1.2a 增加版本化 28 用例回归集、真实模型回归 CLI、断言与报告；MVP1.2b 增加配置快照注入、逐样本改善/退化报告，并恢复设置页配置试验和反馈复用入口。本轮补修评测准确性问题，补充独立验证与真实交互记录。具体结果见收尾报告。

相对于本轮开始时的远端基线，本版没有新增 D1 migration、修改 DB 绑定、引入新工具或扩展 MVP2。发布包含整个 Sites 项目的构建输出，不是单独上传设置页文件。

## 发布账号和模型配置

1. 切换到对原项目有发布权限的账号，读取原项目并确认角色、当前访问范围和环境配置。账号不可访问时不要新建同名站点、不要改变现有访问权限。
2. 保留服务端 `DEEPSEEK_API_KEY`。不要把 `.dev.vars` 或任何密钥放入归档、提交或对话。
3. 用户 2026-09-10 的版本 14 验收已确认 active 为 builtin-v2、全 Pro，且没有 Flash 环境覆盖。这是此前实测记录，发布账号应只读复核当前状态。
4. **不因部署 MVP1.2 而额外发布/恢复模型配置。**旧 MVP1.1.1 清单第 4 节的强制操作已不适用于该已验收状态。若实际状态发生变化，再按用户要求处理，不覆盖既有知识与 Prompt。
5. 如设置可选追溯变量，`OPSMIND_BUILD_SHA` 为本次精确发布 SHA，`OPSMIND_APP_VERSION` 为 `opsmind-mvp1.2`。不需要为发版修改模型或降低为 Flash。

## 构建、打包和发布

使用当前安装的 Sites building/hosting 技能及其工具参数。不要照搬旧清单已经过时的 `package-site.sh` 命令。

```sh
git fetch origin
git status --short
git rev-parse HEAD
git rev-parse origin/main
node /Users/hongbo/.codex/plugins/cache/openai-bundled/sites/0.1.66/scripts/build-site.mjs
node /Users/hongbo/.codex/plugins/cache/openai-bundled/sites/0.1.66/scripts/package-site.mjs /Users/hongbo/vscode/agent/opsmind-sites /private/tmp/opsmind-mvp12.tar.gz
```

以上命令在 Sites 项目目录执行。若接手账号工具要求同步托管源码仓库，由它对同一精确提交完成，不能用 GitHub 已推送代替托管工具要求的源码同步。记录完整 SHA 和归档校验值，保存版本后再部署，按原站点实际访问范围选择工具，等待终态成功并记录 version/deployment ID。

## 发布后验收

- 沿用当前访问门禁；健康接口正常，未授权 chat API 仍拒绝。
- 工单真实查询：完成前有中间进度；完成后停止；刷新可恢复历史与证据。
- 越权请求合理转人工，不存在工单如实回答；会话可继续提问。
- `/settings?tab=experiments` 可直达；草稿、历史版本 preview，A/B 与反馈复用链路可用；active 配置不因 preview 改变。
- 对照本地浏览器记录验证核心交互；生产网关与登录行为必须在发版后实测，本地结果不替代线上结果。

## 回滚

由有权限账号选择实际核实过的上一成功 Sites 版本进行回滚；版本 14 是用户提供的最近稳定验收记录，不假定期间没有其他部署。本版没有新增 migration，不需要删除或重建数据库。
