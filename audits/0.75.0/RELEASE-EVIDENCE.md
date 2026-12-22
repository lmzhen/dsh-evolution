# Evolution 0.75.0 发布证据

- 日期：2026-12-22（Asia/Shanghai）
- 仓库：`D:\dsh\dsh-evolution-1.0`，分支 `evolution-1.0`；上一发布 `v0.74.0`（`aa8f3042d`）
- 平台线：DSH `0.3.0-rc.4`（未变；`platform-line.json` version/floor/cohort 不变）
- 状态：**发布准备完成，待 tag/CI/registry 回填**；CI 发布结果见成功后追加的 §5。

## 1. 本版内容（`v0.74.0..` 未发布提交）

- **Skill 修改轮次 provenance（Phase 1）与最小同轮可见性**（`e1ccd5b3a`）：只采集实际执行作用域——agent turn `(sessionId, turn)` / run 型复用 `tx.runId`；als 仅包 `#executeAux`；`legacy.tx.meta` 单条合并；proposal-mediated 永不成组只带标签；旧/缺失不猜。客户端按不透明 groupKey + 同 label 连续 ≥2 行成组，组头「{来源} · 可见 N 个正文版本」，support 不参与；段 key/组头 id 用稳定 `group:<first.v>`。
- **Round 1 代码复核修复**（`0806a50f4`）：修复 P1 段 key/DOM id 重复与 `aria-labelledby` 错指、同轮标签变化不合并、未知来源标签回退「来源未记录」、窄屏来源标签换行、英文 `批准后生效` → `Applied after approval`；tracker 用真实 `message.toolCallId` 清理映射、`rootCallId` 未命中回退 `callId`、`turn/end` 清空后删除空会话并加 4096 异常会话上限；新增 route 级 `approval.restage` 来源测试。见 `CODE-REVIEW-ROUND-1.md`。
- **Skill 复核提示词整理**（`d605d6732`、`971a6f900`、`b8157e427`）：按执行顺序把范围/信号/排除/先读后写提前，内容放置与安全边界后置；删除无生产者的 `[oversize]` 悬空指引；两轮盲评均支持新顺序（位置标签互换）；撤回了损失 coding 精确性的泛化，只保留等长 `debugging`→`troubleshooting` 一处。
- **包含前批未发布 UI P2 修复**（`8be4c3c51`）：0.74 验收发现的 9 项 P2 根因修复进入本版。
- 文档：`audits/skill-history-sessions/` 设计/评审/复核归档；`docs/developer/release-runbook.md` 待发布后更新 0.75.0 记录。

## 2. 版本与发布面同步

- 版本 `0.75.0`：根与三包 `package.json`、`release-common.mjs` `RELEASE_VERSION`、`install-scope.ts` `FAMILY_VERSION`、client contract test、`gen-registry.json` `familyVersion`、`expiry-registry.json` `targetVersion`、`.github/workflows/release.yml` freeze 步骤标签。
- G04 到期债：`migrate-v1-e2` 续期 `expires 0.75.0 → 0.76.0`（显式记录为 0.75.0 发布债；保留 0.69–0.72 home 离线迁移路径，不做 data-compat 退役决定）；`targetVersion=0.75.0`。
- freeze ledger 按 0.75.0 发布树重建：122 files（locale 8 / ui-i18n 77 / prompts 7 / entry 3 / platform 9 / rows 12 / contracts 6），assets 31，`allowedPaths=[]`、`allowedAssets=[]`。

## 3. 本地预检（2026-12-22，Windows，rc.4 lab overlay）

- overlay：`ci-overlay.mjs --upstream …\r96-rc4-build\upstream-rc4` 成功（17 family aliases，platform line rc.4）。
- 构建：`build-lib` exit 0（`evolution:32.js evolution-all:1.js evolution-host:1.js`；client body 768,596 B）。
- 打包：`prepare-release --scope @lmzhen --version 0.75.0` OK；本地候选 tarball：runtime 796,995 B / all 5,284 B / host 4,091 B（最终以 CI artifact 为准）。
- 全量单测：**606 tests / 606 pass / 0 fail / 0 skipped**（147.9 s，`packages/evolution/evolution/tests/**/*.test.ts`）。
- 门禁 G01–G08：**8/8 PASS**（`075-gates.json`）
  - G01 budget exit 0：src total 42,234 / 50,000；shared 2,707 / 2,712；rows 1,499 / 1,500；client 7,557 / 10,000；scripts 7,393 / 8,000；tests 22,697 lines / 606 declared / 133 specs；over100 0；ge80 27 / 30；overlay 无 docs 目录，docs-budget 为既有 pending 信息项（不影响 PASS）。
  - G02 structure exit 0；G03 generated exit 0；G04 expiry exit 0（migrator 续至 0.76.0）。
  - G05 platform-contract exit 0：11 live checks @ `0.3.0-rc.4`，rows 12/8，client envelope true。
  - G06 parity exit 0：260 implemented / 94 deleted / 0 pending / 0 violations。
  - G07 mutations exit 0：25/25 anchors killed（85.3 s）。
  - G08 release-artifacts exit 0：3/3 tarballs；files 313/13/13；rows all=12 / host=8。
- freeze：repo 根 `check-freeze` 122 checked / 0 changed / 0 missing / 0 approved；`check-assets` 31 checked / 0 changed / 0 missing / 0 approved。
- 说明：上述本地预检在 rc.4 overlay 上执行；freeze/assets 在 repo 根执行（CI 同样在 overlay 前对 repo 根执行）。

## 4. 发布前边界/未声称

- 真实宿主中对新增 Skill 历史 provenance / 同轮分组 UI 的截图与 CUA 真机验收未完成（此前 lab 宿主启动受阻；本版以单测/构建/API route 级测试证明，未宣称真机界面截图验收）；发布后只做公共 npm 新装/启动/API smoke，不补称真机视觉验收。
- 桌面端安装器真机验收沿用 web-only 口径；未重启或升级用户当前 Web/桌面宿主。
- 0.75.0 不声明独立七轴 review receipt；独立子智能体审查为 Round 1 后端/UI 两个新上下文只读复核 + 提示词两盲评，均在归档记录中。
- `evidence/` 下 0.71–0.74 旧版 artifact 保留为历史，不改写。

## 5. CI 发布与 registry 验收

（待 tag `v0.75.0` 推送后回填：GitHub Actions run/job、npm-publish environment approval、三包 registry latest/integrity/provenance、CI artifact 哈希、公共 npm fresh install 结果。）
