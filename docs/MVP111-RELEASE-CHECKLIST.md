# MVP1.1.1 发布清单（交由有站点权限的 GPT 账号执行）

日期：2026-09-10。发布前请确认本地 main 已推送到 origin。

## 1. 发布对象

| 项 | 值 |
|---|---|
| 仓库 | https://github.com/luckywanghb/opsmind-sites |
| 分支 | `main` |
| 发布提交 | `f9601b8`（含 Pro 切换 `390174e`、ST-03 `1fd9f4b`、ST-02 `b07b854`、任务文档与 ST-04 核验报告） |
| 本地代码路径 | `/Users/hongbo/vscode/agent/opsmind-sites` |
| Sites 项目 | `project_id = appgprj_6a9ecfb4adac8191852e12eb0e4fc088`（见 `.openai/hosting.json`；D1 绑定 `DB`，无 R2） |
| 站点地址 | https://opsmind.wanghb0108907915.chatgpt.site （历史地址；发布后以实际返回为准） |

## 2. 发布前本地核对

1. `git log --oneline -1` 确认 main 为 `f9601b8` 或更新。
2. `npm ci` 后 `npm run build` 通过（生成 `dist/`，其中 `dist/server/wrangler.json` 是 D1 测试前提）。
3. 建议回归：`node --import tsx --test tests/*/*.test.ts` 应 163 通过 / 0 失败 / 2 跳过（跳过的 2 项是需真实模型调用的 opt-in 用例）；`./node_modules/.bin/tsc --noEmit` 应 0 错误。
4. 用 Sites hosting skill 的 `scripts/package-site.sh /Users/hongbo/vscode/agent/opsmind-sites <归档路径>` 打包。

## 3. 生产环境变量核对（Sites 环境）

| 变量 | 必需性 | 说明 |
|---|---|---|
| `DEEPSEEK_API_KEY` | 必需（secret） | 真实模型调用凭证，仅服务端 |
| `OPSMIND_BUILD_SHA` | 建议 | 设为发布提交 SHA（`f9601b8`…） |
| `OPSMIND_APP_VERSION` | 建议 | 建议 `opsmind-mvp1.1.1` |
| `DEEPSEEK_BASE_URL` / `DEEPSEEK_REASONING_EFFORT` / `DEEPSEEK_TIMEOUT_SECONDS` | 可选 | 不设走默认 |
| `OPSMIND_CHEAP_MODEL` / `OPSMIND_STRONG_MODEL` | 注意 | **若生产环境仍设为 flash，需改为 `deepseek-v4-pro` 或删除**，否则在无配置路由时优先生效 |

## 4. 关键：发布后配置动作（否则线上仍跑 Flash）

本次 `390174e` 起生产网关尊重“已发布配置”的路由。若站点 D1 里当前 active 配置是旧发布（全 flash），部署新代码后新运行仍会按 flash 执行。发布后必须二选一：

- 设置页 → 模型路由 → 选 `deepseek-v4-pro` → 发布；或
- 设置页 → 恢复内置 v2 默认（全 Pro）生成新发布。

## 5. 发布步骤（GPT 账号的 Sites 工具）

1. `save_site_version`：`project_id` 同上，`commit_sha` 为实际发布提交，附打包归档。
2. `deploy_site_version`（站点已被确认公开发布过；如该账号核实为 owner-only 则用 `deploy_private_site_version`）。
3. `get_deployment_status` 轮询至成功，记录生产 URL 与 deployment id。

## 6. 发布后线上验收（ST-01 线上部分 + ST-05 冒烟）

- 发一个工单类问题（如“查一下工单 WO20260001 的状态”）：答案完成前应看到中间节点进度；完成后进度停止；刷新后历史与终态、进度可恢复。
- 设置页三栏目走查：草稿 → 发布 → 恢复；发布后用新问题验证配置生效（可观察 Run 详情里的模型/配置身份）。
- 无证据/越权问题各一个：应得到合理终态（追问或人工建议），且同一会话可继续提问。
- opt-in 留证：`OPSMIND_RUN_SHARED_PROMPT_LIVE=1` 与 `OPSMIND_RUN_FORMAT_MODEL_COMPARE=1` 各跑一次对应测试。
- ST-05 全量回归（16 场景 + 8 改写/多轮）随后单独执行并记录全部运行。

## 7. 回滚

- 站点层：`list_site_versions` 找上一可用版本，直接 `deploy` 该版本。
- 代码层：`git revert` 对应提交后重新走第 2-5 步。
