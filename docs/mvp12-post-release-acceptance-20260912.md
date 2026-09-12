# MVP1.2 发布后生产验收记录（2026-09-12）

## 验收对象与方式

- 生产地址：https://opsmind.wanghb0108907915.chatgpt.site（Sites 版本 15，提交 9b88fa6619ea8c0c8adaac530165113ad69f32e8）
- 验收时间：2026-09-12 11:24–12:05（Asia/Shanghai）
- 执行方式：独立验收 agent（只读）：浏览器真实操作 + curl API 检查，未修改任何代码与生产配置。
- 验收范围：MVP1.2 发布清单「发布后验收」全部条目 + 用户追加的 MVP1.1.1（稳定演示版）与 MVP1.0.2/1.1 用户可见链路。
- 依据文档：`docs/MVP12-RELEASE-CHECKLIST.md`、`docs/TASK-MVP111-000-overview.md`、`docs/MVP102-11-ACCEPTANCE.md`。

## 逐项结论（14 项：12 PASS / 1 FAIL / 1 BLOCKED）

| # | 验收项 | 区域 | 结论 |
|---|---|---|---|
| 1 | 访问门禁与健康接口（health 200；未认证 chat/threads 401；首页 307 登录跳转） | 1.2 | PASS |
| 2 | 工单真实查询主链路（中间进度、完成停止、刷新恢复历史与证据、答复可读无转义残留） | 1.2 | PASS |
| 3 | 边界行为（越权转人工、不存在工单如实回答、同会话可追问） | 1.2 | PASS |
| 4 | 设置页实验链路（experiments 直达、草稿/历史 preview、A/B、反馈复用、preview 不改 active） | 1.2 | PASS |
| 5 | 网关与登录行为（强制 Sign in with ChatGPT，未认证 API 一律 401） | 1.2 | PASS |
| 6 | 实时节点进度：进行中刷新后进度与终态不恢复 | 1.1.1 | **FAIL → 新问题 #1** |
| 7 | 失败恢复（占用释放） | 1.1.1 | BLOCKED（生产无法安全注入故障；ST-03 代码修复与测试断言在，但生产行为未实测） |
| 8 | 历史追溯（runs/turns/证据刷新后可读） | 1.1.1 | PASS |
| 9 | 配置闭环基线（active=builtin-v2、UI 显示全 Pro） | 1.1.1 | PASS（"无 Flash 环境覆盖"为服务端环境变量，生产外部无法核验，仅以 UI 证据为准） |
| 10 | 场景链路（示例可编辑、不自动提交） | 1.0.2/1.1 | PASS（伴新问题 #3） |
| 11 | 多轮补全（先缺标识→下轮补充→同线程恢复，两轮独立 Run） | 1.0.2/1.1 | PASS |
| 12 | 知识/配置管理闭环（草稿→preview→发布→生效→恢复历史版本） | 1.0.2/1.1 | PASS（备注：发布的附加指令未在答复中体现，疑为模型遵从度问题，非链路缺陷） |
| 13 | 反馈复用（标记 Run→保存样本→用于试验回填） | 1.0.2/1.1 | PASS |
| 14 | 认证边界（config/preview/feedback 未认证全 401） | 1.0.2/1.1 | PASS |

## 新问题清单

### #1 [P1][1.1.1] 进行中运行刷新后进度与终态不恢复

- 复现：发送查询 → 出现"正在运行"后立即刷新页面 → 从历史列表打开该"进行中"会话 → 对话区仅显示用户消息，无任何进度恢复显示（无"正在运行"、无节点列表）；轮询观察 40 秒无更新。运行实际 15.5 秒即在服务端完成，但完成后对话区仍不显示答复、列表仍停留"进行中"，运行详情首次打开显示"刷新中 / 0 执行节点"。再次手动刷新后才恢复终态。
- 疑似位置：`components/opsmind/ChatWorkspace.tsx` 的会话恢复/进度订阅路径（`openThread` 后未完成态轮询或 SSE 重连）；对照 `docs/mvp111-st02-progress-development.md` 的"刷新后恢复"验收语义。
- 验收语义：1.1.1 ST-02 的核心承诺就是"进行中刷新可恢复进度"，本项 FAIL 直接违反该承诺。

### #2 [P2][1.2] 试验 preview 会话混入生产会话历史列表且无标识

- 复现：设置页运行草稿 preview / 历史版本 preview / A-B 比较 → 回工作台 → 历史列表新增 4 条"查一下工单 WO20260001 的状态"（11:35–11:39），打开确认 thread_id 即为 preview Run 的线程（如 A/B B 侧 `03462bf0`）；会话视图与列表均无 preview 标识，与设置页"建立独立 preview Run，不续接生产对话"的声明不符。
- 疑似位置：`app/api/v1/threads/route.ts` + `lib/server/persistence/conversations.ts` 的 `listThreads` 未按 run 的 preview 标记（runtimeMetadata.preview）过滤。

### #3 [P2][1.0.2/1.1] 示例轮播自动轮换期间点击示例填入失效

- 复现：新建对话页，不暂停自动轮换 → 点击示例问题 → 输入框仍为空（截图确认），未填入也未发送；点击瞬间控制台表现为组件重渲染（节点 detach）。暂停轮换后点击填入正常。
- 疑似位置：`components/opsmind/ChatWorkspace.tsx` `EmptyConversation` 的轮播切换与 `handleScenarioPrompt` 的时序竞争。

## 观察项（不计入新问题）

- 控制台 4 条 `[vinext] RSC prefetch setup error: TypeError: f is not a function`（ChatWorkspace chunk），未观察到用户可见影响。
- 已知基线问题（M102-WO-03 等追问轮次不一致、lint 未全绿）按约定未重复上报。

## 环境收尾确认

- 验收结束时 active 配置为 `cfg-version-ac70e0a9`（恢复自 builtin-v2，内容与验收前等价），草稿无残留修改。
- 验收过程新增的真实会话与 1 条反馈样本保留在生产数据中。
