# WP3 Slice 3G 设计：读证据按 (actor, resource, blob) 绑定资源身份，禁止同字节跨路径借用

## 输入 / 定性

`03 S-03（P1）`：Vault read_evidence 主键 (actor, blob)，VaultMemoryHome.evidence.record 已接受 resource（skill:<id>/support:<id>:<rel>/memory:<file>）但只把 blob 写入新表；authorizeChange#requireEvidence 只查 hasRead(actor, blob)，同字节不同路径可互借证据覆盖/删除。目标：E2 写授权证据按 (actor, resource, blob) 精确查询；record 写入 resource；authorizer 根据被改/被覆盖路径推导 resource 校验；旧 v3 DB 迁移到 schema v4（旧 blob-only 行 resource=''，不用于新授权，安全 fail-closed 重读；不再共享给任意资源）。

## 设计

- `vault/schema.ts`：SCHEMA_VERSION=4；read_evidence 列 actor, resource, blob, via, at, last_seq, count；PK(actor,resource,blob)。
- `vault/store.ts`：upgradeV2ToV3 写 schema_version='3'/user_version=3；新增 upgradeV3ToV4 建新表 copy 旧行 resource=''，rename，更新 schema_version/user_version=4；open 支持 v2→v3→v4、v3→v4 升级（readOnly 非当前版本仍报 corrupt）。
  - `listEvidence(actor)` 返回含 resource（ReadEvidence 类型在 shared/model? 检查/增 resource）；`getEvidence(actor, resource, blob)`；`recordEvidence(actor, resource, blob, via, seq)` 用三元键 INSERT/UPDATE。
- `vault/vault.ts`：recordRead(actor, resource, blob, via, seq)、hasRead(actor, resource, blob)、listReadEvidence(actor) 透传。
- `change/vault-home.ts` evidence.record：调用 `recordRead(actorKey, resource, hash, source, headSeq)`（不再丢 resource）。
- `change/authorizer.ts`：helper `resourceOfPath(path)`（skills/<id>/SKILL.md→skill:<id>；skills/<id>/<rel>→support:<id>:<rel>；memory/<file>→memory:<file>；其他 path:<path>）；`requireEvidence(path, blob)` 用 `vault.hasRead(actorKey, resourceOfPath(path), blob)`，错误 params 含 resource/blob。所有 oldEntry/复制 blob 判定调用改为传对应被修改/目标路径：
  - put 覆盖旧内容：oldEntry.path, oldEntry.blob
  - delete/move 旧内容：旧 entry path（move 用 change.from）, oldEntry.blob
  - put 新 blob 已在 beforeBlobs：change.path, change.blob
  - move 新 blob 已在 beforeBlobs：change.to, change.blob
  - 新建 put + beforeBlobs.has(change.blob)：change.path, change.blob
- 测试 `tests/vault/resource-evidence.test.ts`：
  1. 迁移：用 v3 schema fixture（或旧版本 DB helper）打开后 user_version=4、旧 evidence 保留 resource=''；新 record 可按 resource 查询。
  2. 同字节不同路径不互借：两 managed support a.md/b.md 同内容；model 只 record evidence support:demo:a.md/blob；用 SkillWriteService remove_file b.md 应 READ_REQUIRED；record b.md 证据后可删除（或覆盖）。
  3. 同 resource 同字节仍通过（既有 evidence 测试回归）。
  4. 旧 blob-only 行 (resource='') 不授权新资源读取/修改（fail-closed）。
- 验收：定向 vault/change/domain evidence tests + full；budget；PROGRESS WP3 更新。
