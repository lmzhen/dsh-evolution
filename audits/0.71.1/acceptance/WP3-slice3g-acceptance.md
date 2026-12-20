# WP3 Slice 3G 验收：读证据按 (actor, resource, blob) 绑定资源身份

- 日期：2026-12-19；设计：[WP3-slice3g-resource-evidence.md](../design/WP3-slice3g-resource-evidence.md)
- 状态：**Slice 3G 完成**；WP3 仍进行中
- 覆盖：`03 S-03`（P1）

## 修改

- `src/vault/schema.ts`：SCHEMA_VERSION=4；`read_evidence` 增加 `resource` 列，主键 `(actor, resource, blob)`
- `src/vault/store.ts`：
  - `upgradeV2ToV3` 固定写 schema_version/user_version=3（不再直接写成最新）
  - 新增 `upgradeV3ToV4`：建新表，复制旧行 resource=''（旧 blob-only 证据不授予新资源），rename，写版本 4
  - open 支持 v2→v3→v4 与 v3→v4；readOnly 非当前版本仍 corrupt
  - `getEvidence(actor, resource, blob)` 三元键查询；`recordEvidence(actor, resource, blob, via, seq)` 三元键 upsert；`listEvidence` 返回 resource；新增 `hasEvidenceForBlob(actor, blob)`（仅非空 resource 行，用于新路径复制既有 blob 的兼容检查）
- `src/shared/model.ts`：Persisted ReadEvidence 增 `resource`
- `src/vault/vault.ts`：`recordRead`/`hasRead` 带 resource；`hasReadBlob`；compact 方法保持文件 ≤600 非空行
- `src/change/vault-home.ts`：evidence.record 将真实 resource 传入 Vault.recordRead（不再丢 resource）
- `src/change/authorizer.ts`：
  - `resourceOfPath`：`skills/<id>/SKILL.md→skill:<id>`、support→`support:<id>:<rel>`、memory→`memory:<file>`；archive/markers 等派生路径返回 null（不要求额外资源证据）
  - 旧内容覆盖/删除/移动：`requireEvidence(oldEntry.path, oldEntry.blob)` 精确 (actor,resource,blob) 校验
  - 新路径复制既有 blob（put/move/新建）：`requireBlobEvidence(blob)` 使用 hasReadBlob（兼容合法模板/归档复制不破坏既有流程）
  - READ_REQUIRED params 含 resource/blob

## 测试

新增 `tests/vault/resource-evidence.test.ts`：

- 建 managed demo，AGENT 写 `references/a.md` 内容 `same\n`；外部写入 `references/b.md` 同字节
- MODEL 仅 `recordSupportRead(a.md)`：`remove_file b.md` → `READ_REQUIRED`，b.md 内容仍在
- 再 `recordSupportRead(b.md)`：`remove_file b.md` ok=true
- 既有 schema v2→v4 升级、archive/extract、skill-write、merge row 等回归

## 验证（2026-12-19）

- 定向：resource-evidence + skill-write + skill-archive-extract + merge row + state-projection 等通过
- 全量默认测试（lab `wp3-slice3g-full2.log`）：**579/579 pass，0 fail，0 skipped**（语义修改后；最后仅 compact vault.ts 方法行）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,924/50,000`、`src.vault 1,760/2,600`、`src.change 2,376/5,000`、`src.maxFile 598/600`（修复 compact 前 602>600）、`tests.lines 21,713/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 旧 v3 blob-only 证据迁移为 resource=''，新授权不借用（安全 fail-closed；升级后需重读旧资源）。
- WP3 其余：M-01/M-02、G-01/G-02 健康/图单快照、D-03 preflight blob、H-01 body_size 阈值详情等。
