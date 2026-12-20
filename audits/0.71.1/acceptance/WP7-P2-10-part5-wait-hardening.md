# WP7 P2-10 补充验收：rows 测试 waitFor 截止时间从 3s 提高到 15s

- 日期：2026-12-19；背景：P2-10 part3 全量首跑 `WP7 rows/review aux completion retries after missing ports...` 在并发负载下 3 秒等待偶发超时（单跑/重跑通过）。
- 修改（仅测试）：`tests/ops/rows.test.ts` 三处 waitFor 截止 `Date.now()+3000` → `Date.now()+15000`；失败 predicate 断言不变，避免满载误报，不放宽任何行为断言。
- 验证：全量（lab `wp7-rows-wait-full.log`）**588/588 pass**，budget verdict 0（`src.total 41,123/50,000`、`src.maxFile 598/600`、`tests.lines 21,941/55,000`）。
- 未发布/未打 tag。生产 P2-8 剩余项、P2-9 原子持久化仍待。
