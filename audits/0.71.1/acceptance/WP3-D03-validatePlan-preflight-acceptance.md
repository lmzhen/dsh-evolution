# WP3 D-03 验收：validatePlan 只读预检，授权使用 transient plan blobs，不再 putBlob 污染 vault

- 日期：2026-12-20；状态：**D-03 完成**
- 根因：VaultHome.validatePlan 对 txPlanBlobs 调用 `vault.putBlob(item.bytes,'blob')` 校验 hash，把未提交计划内容写入对象表（副作用）；authorizer 的 assertNewContent/memory budget 又通过 vault.readBlob 查新内容，因此必须先用 transient 映射传入。
- 修改：
  - `src/change/authorizer.ts`
    - AuthorizeOptions 新增 `transientBlobs?: ReadonlyMap<string, Uint8Array>`
    - `blobBytes(vault,blob,path,transient?)`：优先 `transient.get(blob)`，否则 vault.readBlob；缺失仍 BLOB_MISSING
    - assertNewContent：新内容 bytes、skill doc current（old blob）与 memory 最终条目 bytes 查询传 `ctx.transientBlobs`；旧内容仍可回退 vault.readBlob；威胁扫描/预算/文档校验/证据逻辑不变
  - `src/change/vault-home.ts`
    - validatePlan：不再 putBlob；用 `this.#vault.io.hash(item.bytes)` 纯计算校验 CONTENT_HASH_MISMATCH；构建 `transientBlobs = Map<blob,bytes>`（仅本计划内容）
    - `#authorizeLegacy(..., transientBlobs?)` 传入 authorizeChange 时合并 `{...options, transientBlobs}`；propose/apply 仍不传 transient、按既有先 putBlob 后授权流程
  - 测试 `tests/curator/consolidate-policy.test.ts` 新增 `D-03 validatePlan authorizes transient plan blobs without writing them`：
    - build 有效 skill.consolidate plan（多 blob）
    - 记录当前 vault 中不存在的计划 blobs，validatePlan 返回 ok
    - 断言 validate 后所有新 blobs 仍 `vault.readBlob(...) === null`（无对象写入）
- 验证：consolidate-policy.test **8/8 pass**；全量（lab `wp3-d03-preflight-full.log`）**589/589 pass**（新增 1 test）；budget verdict 0（src.change 2,374/5,000、src.total 41,133/50,000、src.maxFile 598/600、tests.lines 21,972/55,000）。
- 未发布、未打 tag。
