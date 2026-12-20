# WP3 H-01 补充验收：body_size probe 显式输出 soft token limit，H-01 完成

- 日期：2026-12-20；状态：**H-01 完成**（前序 3F 已处理 dup/overlong/narrow/pointer/demand 显式文案；本片补齐 body_size 阈值信息）
- 修改：
  - `src/domain/skills/health/health-probe.ts`：
    - ProbeOptions 增加可选 `softBodyTokens?: number`
    - `probeSkillSignal(signal,snapshot,opts)`，computeProbe 传 opts
    - `body_size`：可读 body 时仍输出 `body=N chars`；若 opts.softBodyTokens 定义则追加 `soft_tokens_limit=<limit> tokens`（纯 computeProbe 无 opts 保持旧形状）
  - `src/domain/skills/health/health.ts`：导入 `softBodyTokenBudget`；`probe()` 传 `{...dedupOptions(opts), softBodyTokens: softBodyTokenBudget(this.#thresholds())}` → probe 使用与 facts 相同的 live curator.health* 阈值/单位，不再只给裸 chars
  - `tests/domain/health-service.test.ts`：deploy-service/no-desc/created-skill 断言 detail[0] 仍 `body=N chars` 且 detail[1] 匹配 `soft_tokens_limit=\d+ tokens`；support-heavy detail length=2（仍无 support oversize 细节混入 probe；facts 有）
- 验证：health-service.test **18/18 pass**；全量（lab `wp3-h01-body-size-full.log`）**588/588 pass**；budget verdict 0（domain 17,662/30,000、total 41,130/50,000、maxFile 598/600、tests.lines 21,957/55,000）。
- H-01 前序 3F + 本片：dup_heading/overlong_line/narrow_name 正常=none；pointer partial missing=0 显式 unknown；demand known-empty 与 unknown 区分；body_size 阈值 soft_tokens_limit 显式。未宣称读屏/浏览器视觉（WP9 真机）。
