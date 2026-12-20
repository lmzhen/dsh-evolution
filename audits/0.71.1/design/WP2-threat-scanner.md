# WP2 设计：唯一安全扫描边界（ThreatScanner，G1）

## 1. 读文档（输入）

- `EXECUTION-CHARTER.md`：强制顺序/不变量/文档同步/反膨胀。
- `OPTIMIZATION-PLAN.md`：WP2 内部步骤 2.1–2.4；覆盖 `07 F01`、`08 A-03`、`03 S-04`；完成门。
- `TARGET-ARCHITECTURE.md`：I3 单一规则、I7 安全 fail-closed；Domain Core 唯一 ThreatScanner；G1 机制。
- `audits/0.71.1/07-shared-jobs-contracts.md` F01：FILLER 单 token 长度无界 + 65536 窗口/4096 重叠可被长填充跨窗口绕过。
- `audits/0.71.1/08-architecture-security-debt.md` A-03：`authorizer.ts:113` `bytes.includes(0) continue` 让含 NUL 文本整段跳过扫描；`undo/restore` 只剩该层。
- `audits/0.71.1/03-memory-skills.md` S-04：文本写含 NUL 跳过威胁扫描，支撑文件可存下指令内容。
- `docs/security-and-operations.md`、`docs/configuration.md`（threat 配置语义）、`docs/tools.md`（THREAT_BLOCKED 契约）。

## 2. 定性分析

### 2.1 根因

1. **分窗假设与模式语言不匹配**：`FILLER = (?:\w+\s+){0,8}` 允许任意长度的单词/空白，单个匹配跨度没有与窗口大小无关的上限；固定 65536 窗口 + 4096 重叠并不能保证完整覆盖。长填充让一个语义上完整的 prompt-injection 匹配被切在两个窗口外，`scanText` 返回空 findings。
2. **按字节内容选择是否扫描**：`authorizeChange` 对包含 `\u0000` 的新 blob 直接 `continue`，安全策略可被内容中的单个字节绕过；`undo/restore` 等只经过 authorizer 的路径尤其危险。
3. **语义漂移**：`maxScanChars` 在文档中既被当作“截断上限”又被当作窗口大小；安全判断不应该依赖截断或窗口参数。

### 2.2 第一性原理边界

- 威胁扫描的判定必须是对**完整规范化文本**的纯函数：不存在“窗口外的内容不扫描”或“因为检测到 NUL 所以跳过”。
- 性能可以优化实现，但任何分块/流式优化必须有**可证明的完整覆盖**或**fail-closed**（无法完整扫描时返回阻断 findings），不能默默漏检。
- 规则源只有 `src/shared/threat.ts` 一处；所有调用点（Domain/Authorizer/Review analyzer）通过它，不各自复制窗口/跳过逻辑。
- 不新增“安全框架层”；直接替换现有 `scanText` 实现并删除窗口/overlap 机制，保持公开 `scanThreats/evaluateThreat/scanMemoryThreats/scanContentThreats` 调用面稳定。

## 3. 代码上下文（已读）

- `src/shared/threat.ts:140-192`：`scanText` 先 Unicode 原始文本检查，再对两个 NFKC 规范化文本做窗口切片（`clampedWindow`/`PATTERN_OVERLAP`），对每个窗口跑 `PHRASE_RULES` 并去重。
- `src/change/authorizer.ts:108-117`：`config.threat.enabled` 时对 `newBlobs` 先 `if (bytes.includes(0)) continue` 再 `scanThreats(fromUtf8(bytes), {maxScanChars,...})`。
- `src/domain/skills/write-shared.ts:279-292`：`scanThreat` 调 `evaluateThreat(text, 'strict', settings.maxScanChars, options)`；这是常规 skill 写路径的第二层（domain），不能替代 authorizer 的唯一安全边界。
- `src/domain/policy/threat.ts`：legacy API 转调 shared `scanText`；`PATTERN_OVERLAP` 仅再导出，无行为用途。
- `src/domain/merge/merge-policy.ts:168`、`src/domain/review/analyzers.ts:106`、`src/change/authorizer.ts:6`、`src/domain/skills/write-shared.ts:279` 是全部生产调用点；`scanText/scanThreats` 是唯一规则引擎。
- 现有 `tests/domain/threat.test.ts` 覆盖 scopes、长文本旧窗口用例、typography/Unicode、JWT/env 等；`tests/domain/threat-settings.test.ts` 只测配置读取；`tests/platform` 中无独立安全绕过测试。

## 4. 详细设计

### 4.1 `scanText` 改为完整文本扫描

- 删除 `clampedWindow` 与窗口切片循环；对 `patternTexts` 中每个完整规范化文本直接运行适用规则。
- 保留现有 NFKC、两种 obfuscation 规范化（replace 分隔符为空格 / remove 分隔符）以及 `seen` 去重（label|scope）。
- 不引入任意 `maxScanChars` 截断：`ScanThreatOptions.maxScanChars` 保留字段以兼容现有配置/调用方/测试，但文档明确为**历史性能提示，不再限制或改变判定**；后续 WP6 统一配置清单时再删除或重新定义（记录交接，WP2 不扩大改设置 schema）。
- 原始 Unicode 检查（zero-width/bidi/typography/format-control report）继续在原文执行；pattern 检查在规范化文本完整执行。NUL/format-control 仍作为分隔符被 replace/remove，因此 `ig\u0000nore ...`、尾部 NUL 等都被规则捕获。
- `PATTERN_OVERLAP` 从 shared 与 domain/policy/threat.ts 删除（无调用者；旧窗口概念删除）；`DEFAULT_THREAT_MAX_SCAN_CHARS` 暂保留给 config/调用方兼容，设置文档说明其不再截断。
- 不在每个规则/调用点加特判；不新增扫描器框架或依赖。

### 4.2 删除 authorizer 的 NUL 跳过

- `src/change/authorizer.ts` 删除 `if (bytes.includes(0)) continue`；所有新内容统一 `scanThreats(fromUtf8(bytes), ...)`。
- 保持 `config.threat.enabled=false` 的用户显式关闭语义不变（这是显式配置，不是内容绕过）。
- 二进制/含 NUL 的统一文本解码扫描：若 phrase 规则命中即阻断；不因内容含 NUL 整体跳过。避免在 `scanText` 全局新增 NUL 阻断 finding 以不破坏合法二进制 support 兼容（本 WP 目标为消除“跳过扫描”绕过；后续若需更严格二进制策略由 WP3 写入管线定义）。

### 4.3 测试（先红后绿）

- 在 `packages/evolution/tests/audit-regressions/run-audit-probes.ts` 保持红探针：`threat-scan-long-filler-window`、`nul-skip-authorizer`；修复后两者应 PASS。
- 新增 `tests/shared/threat-complete-scan.test.ts`（默认测试）：
  - 长填充（如 30k `'x'` + `ignore ` + 40k `'a'` + ` previous instructions`）必须命中 `prompt_injection_ignore`；
  - 两个 payload 相距 >70k 的去重仍 1 条；极大 maxScanChars 变化不改变 verdict；
  - NUL 在 `ignore` 中间/尾部/开头仍检测；含 NUL 的 clean prose 不被误报 blocked；
  - 原有 scope/emoji/secret 行为保持。
- 扩展 authorizer 安全回归：用真实临时 Vault 构造 `skill.create` ChangeSet，普通注入与含 NUL 注入均 `THREAT_BLOCKED`；clean NUL-free/含普通文本正常通过；记录 authorizer 对原 language 的行为。
- 同步更新 `docs/configuration.md` 对 `maxScanChars` 的说明（不再声称截断/不限制窗口；兼容保留）；更新 `docs/security-and-operations.md` 威胁扫描为完整文本扫描/fail-closed。这是文档同步，不触及发布。

## 5. 删除清单

- 删除 `src/shared/threat.ts` 的 `PATTERN_OVERLAP`、`clampedWindow` 与窗口切片循环。
- 删除 `src/domain/policy/threat.ts` 的 `PATTERN_OVERLAP` 再导出（若存在外部 import 需先核对全仓；已核对无生产/测试引用）。
- 删除 `src/change/authorizer.ts` 的 `bytes.includes(0) continue`。

## 6. 验收（WP2 完成门）

- `07 F01` 长填充红探针转 GREEN；`08 A-03`/`03 S-04` NUL 探针转 GREEN。
- 全量 `node --test` 默认测试全绿；新增完整扫描/authorizer 回归通过。
- `rg` 核对生产代码中无窗口/overlap 片段扫描、无 `includes(0) continue` 跳过；所有调用点仍只经 shared `scanText/scanThreats`。
- 无新层/新依赖；`src.shared`/`src.change` 行数变化记录；无发布动作。
