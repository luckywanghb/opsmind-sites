# TASK-MVP2-08 — live 证据补跑（DeepSeek 余额恢复后的最终回归复核）

日期：2026-09-13。执行人：独立测试子代理（全新上下文，未参与 MVP2.0–2.2 开发与修复）。
基线：`main @ 359940d`（含 MVP2-07 工具链重试口径）。
范围：只落测试产物（docs/），未改任何产品代码（`git status` 中除本文件与回归产物外无变更）。
遗留背景：MVP2.0–2.2 验收为有条件通过（docs/TASK-MVP2-06-ACCEPTANCE.md），遗留项是
DeepSeek 余额耗尽（-0.86 CNY，is_available=false）导致修复后 v1 28 例 live 未补证；
此后工具链新增三档重试口径（--rounds，pass/fail/flaky，docs/TASK-MVP2-07-TOOLING.md）。

## 1. 余额探测（任务第 1 步）

| 时点 | 探测方式 | 结果 |
|---|---|---|
| 跑前 19:48 CST | `GET https://api.deepseek.com/user/balance` | `{"is_available":true,"total_balance":"19.13"}` CNY（充值余额 19.13，赠送 0） |
| 跑中 ~20:15 CST | 同上（花费监控） | `is_available:true, total_balance 9.15` CNY |
| 跑后 ~20:34 CST | 同上 | `is_available:true, total_balance 4.94` CNY |

结论：账户已充值恢复可用（对比 06-ACCEPTANCE 记录的 -0.86 / is_available:false），
**live 补证条件满足，执行完整回归**。

## 2. live 回归执行（任务第 2 步）

命令（沙箱外提权，与失败基线同口径——runner 无 --config）：

```
DEEPSEEK_API_KEY=... node --import tsx scripts/regression/run.ts \
  --suite evals/regression-v2.json --mode live --rounds 3 \
  --out docs/regression/mvp2-live-final-20260913
```

- 终态日志：`mode=live cases=42 rounds=3 passed=29 failed=5 flaky=8 durationMs=2727051`
- 耗时 45.5 分钟；执行失败 0 个 case；规则检查问题 0 条；格式失败 0/67 轮。
- 产物：`docs/regression/mvp2-live-final-20260913/report.md` + `result.jsonl`
  （169 行 = 42 聚合行 + 127 条 case_round 逐轮原始记录，逐轮 runIds 可追溯）。

### 三档结果（42 例 × 每例 3 轮，全过=pass / 全败=fail / 部分过=flaky）

| 档位 | 计数 | 明细 |
|---|---|---|
| **pass** | **29** | 含 M20-SOP-01..06 全 6 例 ✓✓✓、M21-HANDOFF-01..03 全 3 例 ✓✓✓、M22-LOG-01/02 ✓✓✓ |
| **fail（全败 3/3）** | **5** | M102-CORR-03、FAIL-D1-02、M102-INC-01-P1、M102-SOP-02-P1、M102-CORR-01-P1 |
| **flaky** | **8** | M102-WO-03(2/3)、M102-INC-01(2/3)、M102-SOP-02(1/3)、M102-SOP-03(1/3)、FAIL-D1-04(1/3)、M22-LOG-03(1/3)、M22-LOG-04(2/3)、M22-LOG-05(1/3) |

5 个 fail 全部为 3/3 轮全败（非单次漂移固化判定有据）；flaky 8 例逐轮表格见报告
「不稳定用例」专节，均不计入 blocking fail 且未静默吞掉。

## 3. 与修复前后证据对比 & v1 28 例退化判定

### 对照链

| 证据 | 口径 | v1 28 例结果 |
|---|---|---|
| 修复前独立测试 live（mvp2-live-20260913） | 单轮 | 24 通过 / 4 失败（M102-SOP-03、M102-CORR-03、M102-INC-01-P1、M102-SOP-02-P1） |
| 修复过程 live（mvp2-live-routing-fix-20260913，仅 M20/M21/M22 14 例） | 单轮三轮 | 修复前 4/14 → 修复后 13/12/10 of 14（余额耗尽中断，v1 未跑） |
| **本次最终回归（mvp2-live-final-20260913）** | **3 轮三档** | **18 pass / 5 fail / 5 flaky** |

### v1 是否退化

- **判定为退化（pass→fail，全败固化）的 2 例：**
  - **FAIL-D1-02**（查询未登记编号应 not_found 直答）：基线单轮 ✅，本次 ✗✗✗——
    模型三轮都转为 ASK_USER 追问而非直接查询回复（final_action_in/terminal_status_in）。
  - **M102-CORR-01-P1**（关联问题跨轮排查）：基线单轮 ✅（含 1 追问轮），本次 ✗✗✗——
    模型未按预期补齐 incident_query 并错误终局（required_tool_used/evidence_source_present 等 4 条 blocking）。
  - 按 TASK-MVP2-07 判定矩阵（flaky→fail = regressed；pass→fail 同判退化），这两例
    属 v1 范围的产品行为回归，失败形态均为模型决策漂移类（追问/选路差异），
    非 05-FIX 直接改动的 SOP/交接/日志路由路径。
- **持续失败（非新增）**：M102-CORR-03、M102-INC-01-P1、M102-SOP-02-P1 基线即败，
  本次仍全败——遗留不稳定项，非本次引入。
- **改善**：M102-SOP-03 基线败 → 本次 flaky（1/3 过）；M20 6 例与 M21 3 例修复后
  稳定全过（对比修复前 0/6、0/3），05-FIX 修复目标达成。
- **M22 符合验收预期**：LOG-03 稳定性 1/3 与验收记录 R1 一致（flaky 未固化），
  LOG-04/05 为 flaky 未全败；LOG-01/02 稳定通过。

## 4. 工具链自测复核（任务第 4 步）

| 检查 | 命令 | 结果 |
|---|---|---|
| 单测全量 | `npx vitest run`（沙箱外） | ✅ **305 passed / 2 skipped**（49 文件通过 + 2 跳过），10.6s |
| 构建 | `npm run build` | ✅ 通过（14 路由含 handoff API，vinext build complete） |

与 MVP2-07 声明基线（294+11=305）一致，工具链无回归。

## 5. 实际 usage / 成本

- runner 报告 usage：**输入 3,407,002 / 输出 140,733 / 合计 3,547,735 tokens**，
  覆盖率 42/42 case（跨 3 轮求和，无未知估零）。
- 余额口径实际花费：**19.13 − 4.94 = 14.19 CNY**（跑中监控 9.15 与节奏吻合）。
- 单轮基线（821s）花费约 1/3 量级，3 轮口径成本约为单轮 2.4 倍，符合逐例重试预期。

## 6. 结论

**证据补齐完成（有条件）**：
1. 余额恢复（19.13 CNY，is_available=true），修复后 v1 28 例 live 补证已执行，
   42 例 × 3 轮三档完整产物落 `docs/regression/mvp2-live-final-20260913/`。
2. 最终三档：pass 29 / fail 5（全败）/ flaky 8；M20 全过、M21 全过，
   05-FIX 修复目标经 live 复核成立。
3. **v1 存在 2 例退化（FAIL-D1-02、M102-CORR-01-P1：基线通过 → 本次 3/3 全败）**，
   另有 3 例为基线即败的固化（非新增）。建议下个迭代按 MVP2-07 矩阵跟进这 2 例
   （均为模型决策漂移形态，可先以 flaky 观察集追踪，若持续全败需 Prompt/决策输入再平衡）。
4. 工具链自测复核通过（vitest 305/2 skipped、build ✅）。
