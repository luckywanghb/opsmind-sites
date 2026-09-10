# M12B-02 开发报告 — 对比引擎 + 报告 + CLI

日期：2026-09-10。分支：task/mvp12b-02-compare。

## 交付物

| 文件 | 说明 |
| --- | --- |
| `lib/eval/compare.ts` | 结果加载（jsonl 解析 + 形状校验）、套件/模式一致性校验、逐 case 对齐与翻转求值、汇总计算、CompareReport 渲染（JSON + Markdown） |
| `scripts/regression/compare.ts` | CLI：`--a <dirA> --b <dirB> --out <dir>` → `compare.json` + `compare.md`；退出码 0 = 对比完成（退化是数据不是进程失败），2 = 参数/输入错误 |
| `tests/regression/compare.test.ts` | 10 个纯逻辑用例（无 loopback 依赖） |
| `docs/regression/compare-self-smoke/` | 自对比冒烟产物（compare.json + compare.md） |

未改动 `runner.ts` / `report.ts` / `assertions.ts` / `checks.ts`（M12B-01 并行），compare 只读 `result.jsonl` 文本，不 import runner 运行时。

## 口径定义（与冻结契约 / 1.2a 对齐）

- **输入解耦**：只读两个运行目录的 `result.jsonl`，不重跑。首行必须是 `record="suite"` 头，`suite_id` + `suite_version` + `mode` 任一不同即拒绝并逐条说明（中文错误信息）。
- **case 级翻转**：沿用 1.2a runner 记录的 `passed` 口径 —— 「blocking 断言全过 **且** 全案执行完毕」（与 `report.ts` 通过率同一口径；执行失败但没有 blocking 断言失败的 case 计为失败侧）。四类：改善（A 失败 → B 通过）、退化（A 通过 → B 失败）、持续通过、持续失败，持平两类分列。
- **逐断言翻转明细**：`result.jsonl` 只持久化失败断言（`blocking_failures` / `non_blocking_failures`），因此明细覆盖「已修复 / 新增失败 / 持续失败」三种方向、blocking 与非 blocking 均列出；通过→通过不可观测（见已知局限）。
- **汇总**：四类计数、终态通过率前后、证据校验失败计数前后、格式失败计数前后、平均/总追问轮数、平均/总耗时、usage 前后合计（任一 case 缺 usage 则合计标「未知」并给出覆盖率 x/y）、双方 configIdentity（取各运行首个 case 的记录）。
- **报告硬性元素**：必有「退化」小节（为空明示「无退化。」）；末尾必有「小样本结果仅代表该测试集，不宣称总体准确率。」声明。
- **未对齐 case**：仅存在于一侧的 case 不参与翻转统计，单列「未对齐 case」小节明示。

## 示例报告片段（selftest-sample 自对比冒烟）

命令：

```
node --import tsx scripts/regression/compare.ts \
  --a docs/regression/selftest-sample --b docs/regression/selftest-sample \
  --out docs/regression/compare-self-smoke
```

输出：`suite=opsmind-regression vselftest-0.1 mode=selftest 改善=0 退化=0 持续通过=3 持续失败=0`（exit 0）。报告节选：

```
## 退化

- 无退化。

## 持平

- 持续通过（3）：ST-01、ST-02、ST-03
- 持续失败（0）：无

| usage 合计 | 未知（0/3 个 case 取得 usage） | 未知（0/3 个 case 取得 usage） |

小样本结果仅代表该测试集，不宣称总体准确率。
```

同结果对比 = 全部持平，符合预期。拒绝路径实测：mode 不同 → `input error: 两次运行不可比，拒绝对比：mode 不同（A=selftest，B=live）`，exit 2；缺 `--b` → exit 2。

## 验证证据

- `npx tsc --noEmit`：0 错误。
- `npm run build`：通过（vinext build 完成）。
- `npm run lint`：告警全部位于 `components/ui/*` 与 `hooks/use-mobile.ts`（既有），本任务四个新文件零告警，无新增。
- `node --import tsx --test tests/regression/compare.test.ts`：10/10 通过（改善/退化/持续通过/持续失败、断言级 fixed/new/persistent 含非 blocking、suite_id/suite_version/mode 三种不匹配拒绝、usage 缺失标未知、空退化小节明示 + 小样本声明、未对齐 case 排除、汇总指标、畸形输入诚实报错）。
- 全量 `node --import tsx --test tests/*/*.test.ts`（提权，loopback 需要）：206 tests / 204 通过 / 0 失败 / 2 跳过。基线 196/194/0/2 + 本任务新增 10 个全过 = 不劣化。

## 已知局限

1. **断言明细只见失败**：`result.jsonl` 不记录通过中的断言，「通过→通过」不可观测；若未来需要全量断言轨迹，需 1.2a 产物先记录全量 outcomes（runner/report 改动，超出本卡边界）。
2. **configIdentity 取首个 case**：与 `report.ts` 口径一致；同一运行内不同 case 身份不一致时不会逐 case 列出（ runner 目前逐 case 记录，实际一致）。
3. **usage 合计从严**：任一 case 缺 usage 即整体标「未知」，不做部分合计（避免把不完整数据当完整成本）。
4. 未对齐 case 只报告不拒绝：suite 头一致但 case 集不同（如手工裁剪）时仍可对比，交集参与统计、差集单列。
