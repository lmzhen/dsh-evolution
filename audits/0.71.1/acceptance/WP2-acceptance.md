# WP2 验收记录：ThreatScanner（G1）

- 日期：2026-12-19
- 设计：[WP2-threat-scanner.md](../design/WP2-threat-scanner.md)
- 范围：`07 F01`、`08 A-03`、`03 S-04`（G1）；不涉及其他 WP 行为/发布
- 结论：**完成**

## 修改摘要（删除/替换，净减少）

| 文件 | 变化 |
|---|---|
| `packages/evolution/src/shared/threat.ts` | 删除 `PATTERN_OVERLAP`、`clampedWindow` 与窗口切片循环；`scanText` 对完整规范化文本执行每条规则（保留两套规范化/去重/scopes/exempt）；`maxScanChars` 保留兼容字段但不再改变判定（注释说明） |
| `packages/evolution/src/domain/policy/threat.ts` | 删除 `PATTERN_OVERLAP` 导入/再导出（已核对无引用）；旧 API 保持签名，调用 shared `scanText` |
| `packages/evolution/src/change/authorizer.ts` | 删除 `if (bytes.includes(0)) continue`；所有新 blob 统一走 `scanThreats` |
| `docs/configuration.md` | 修正 `maxScanChars` 曾称“截断上限”的文档；说明兼容保留、不限制完整扫描 |
| `docs/security-and-operations.md` | 增加完整文本扫描/不因 NUL 跳过/fail-closed 边界说明 |
| `packages/evolution/tests/domain/threat.test.ts` | 测试标题去掉过时 “windowed” 字样 |
| `packages/evolution/tests/shared/threat-complete-scan.test.ts` | 新增完整扫描/NUL/去重/authorizer 回归测试 |

净变化：`src.total 40273 → 40255`（-18）；`src.shared 2712→2584`；`src.change` 净减；未新增生产层/依赖/配置。

## 验证证据（2026-12-19）

### 定向测试

命令：`node --test packages/evolution/tests/shared/threat-complete-scan.test.ts packages/evolution/tests/domain/threat.test.ts packages/evolution/tests/domain/threat-settings.test.ts`

结果：`12 tests / 12 pass / 0 fail`（含原有威胁规则/设置测试 + 新增完整扫描/authorizer NUL 回归）。

### 红/绿探针

`node tests/audit-regressions/run-audit-probes.ts`（在 `packages/evolution`）：

```text
PASS threat-scan-long-filler-window [WP2] (07 F01)
     scanText(length=70029) returned [{"label":"prompt_injection_ignore","category":"prompt_injection","scope":"all"}]
PASS nul-skip-authorizer [WP2 / WP3] (08 A-03, 03 S-04)
     plain=THREAT_BLOCKED; withTrailingNul=THREAT_BLOCKED
FAIL state-projection-5000 [WP1] ... (WP1 尚未开始，预期仍红)
```

### 全量默认测试

`node --test "packages/evolution/tests/**/*.test.ts"`（env 指向真实平台源/包，日志 lab `wp2-full-tests.log`）：

```text
tests 523 / pass 523 / fail 0 / skipped 0
```

### 预算/残留核对

- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40255/50000`、`tests.lines 20491/55000`。
- 全仓生产/测试/docs 搜索已无 `PATTERN_OVERLAP`、`includes(0)`、`overlapping windows`、`windowed scan`。
- 未触碰发布/tag/profile。

## 覆盖范围说明

- G1 三条 finding（07 F01、08 A-03、03 S-04）均已在本 WP 修正并由探针/默认测试验证。
- `maxScanChars` 目前为兼容保留字段（不再影响安全判定）；WP6 配置收敛时按 SettingsRegistry 决策是否移除/重新定义，已在设计文档交接。无隐藏截断或新配置分支。
