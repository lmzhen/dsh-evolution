# WP3 M-02 验收：over-limit 规范记忆被完整注入时记录实际展示 hash 的读证据，模型可执行 shrink-only remove 恢复

- 日期：2026-12-20；状态：**M-02 完成**
- 根因：renderContextNow 对 canonical 或 over-limit 都展示完整安全正文，但 memory.inject 证据仅当 view.state==='canonical' 才记录；over-limit 下模型看到全文却无读证据，后续 remove 因 READ_REQUIRED 被拒。
- 修改（`src/domain/memory/memory-service.ts` renderContextNow）：
  - memory.inject 记录条件从 `view.state === 'canonical'` 扩为 `(view.state === 'canonical' || view.state === 'over-limit')`，仍要求 `view.hash !== null && filtered === 0`（只有完整展示未被威胁过滤的规范正文才记录精确展示 hash）
  - external 非规范正文、threat 过滤后部分正文、oversized 跳过、inactivePreset 仍不记录证据
- 测试（`tests/domain/memory-service.test.ts` memory renderContext 用例新增 over-limit 段）：
  - fixture memoryChars=50；rawWrite overFact='a'.repeat(60)+'\n'，断言 svc.read('memory').state==='over-limit'
  - 新 session actor renderContextNow 输出包含完整 overFact，evidence.get(actor, memoryResource('MEMORY.md')).hash === svc.read('memory').hash
  - 同一 actor svc.write remove old_text=overFact 成功（ok=true）——降预算后模型可自行 shrink-only 恢复
- 验证：memory-service + memory-model + memory-budget-default **11/11 pass**；全量（lab `wp3-m02-overlimit-evidence-full.log`）**589/589 pass**；budget verdict 0（domain 17,668/30,000、total 41,139/50,000、maxFile 598/600、tests.lines 21,985/55,000）。
- 剩余：WP3 M-01 token/char 预算唯一口径与审批重验未做。
