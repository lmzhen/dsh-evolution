# DCR-85 纯插件侧长期设计（Supersedes P-ADR-02）

- 状态：**Implemented（store + host slice）；真实 profile/client 验收待完成**
- 范围：`@lmzhen/dsh-evolution` 的 store、IO、skill tree、迁移、失败模型
- 取代：`13-platform-seam-adr.md`（该 ADR 请求平台新增 `writeBytesAtomic`/fsync，违反纯插件侧约束）

## 0. 第一原则

本插件只使用 DSH 已公开的插件 seam：

- 插件自有的 `NodeFsPort`（host 生产介质，写 `<profileContext.home>/dsh-evolution`）；
- `ctx.fs` 文本读写（FileKernel/测试/可选文件后端）；
- 平台已有的 atomic rename（`atomic-write` 的进程崩溃原子性）；
- 现有的 command/tool/route/connection 注册面。

**不修改平台源码，不要求新增平台公开 API，不 fork 平台原语，不建第二套 IO/锁/原子写。**

遇到平台能力不足时，先问“产品是否真的需要这个能力”，再改设计；不允许把平台缺口包装成兼容层。

## 1. 产品能力边界

### 1.1 skill 只支持 UTF-8 文本

skill 的文件集合限定为 UTF-8 文本：

- `SKILL.md`；
- `references/*.md`；
- `scripts/*.sh`、`*.js`、`*.py` 等文本脚本；
- 其他 UTF-8 文本文件。

不支持图片、二进制、字体、压缩包。  
理由：

- Markdown 形态的 skill 本来以文本为主；
- 平台 `ctx.fs` 没有二进制公开写面，materialize 无法把二进制原样落到技能目录；
- 如果 store 收二进制但运行时不落地，会造成“看起来支持、实际不可用”的假象，违反单一事实源。

**迁移策略**：旧 skill 只要包含一个非 UTF-8 文件，整条 skill 进 `failed`，不部分导入；报告原因，不静默丢 asset。

### 1.2 host 介质：插件自有 NodeFsPort

web profile 的 `ctx.fs` 是 sandboxed FS，默认 read-only；纯插件不能改 sandbox 策略，也不能要求用户改部署策略。生产 host 因此使用插件自有的 `NodeFsPort` 写 `<profileContext.home>/evolution`：

- 只一个插件 IO 出口，仍由 FileKernel/`writeTextAtomic`/`writeFileLock` 串行；
- 不写平台源码、不新增平台 API；
- `ctx.fs` 只保留测试/可选文件投影；
- 代价：绕过平台 sandbox，插件必须只在 plugin-owned home 下写；root 不允许用户输入路径逃逸。

> 这是有意的 pragmatic 例外：平台 `storageDomain` 虽可写，但 domain 内存按 open 快照读取，跨进程 writer 看不到对方 head，不能提供跨进程正确性；文件 + HomeFence 才能满足双进程语义。

### 1.3 存储对象仍是二进制语义，但编码为文本信封

`BlobRef`/`TreeManifest` 的语义不变：`sha256` 是**原始字节**的 hash，`bytes` 是原始字节长度。

对象在文件后端上的持久形态是文本 JSON 信封：

```json
{"v":1,"encoding":"base64","bytes":123,"sha256":"<64-hex>","data":"<base64>"}
```

- 路径：`objects/<sha256>`（内容寻址，无扩展名）；
- 写入：`writeTextAtomic(path, JSON.stringify(envelope))`；
- 读取：`readText` → 严格 parse → base64 decode → 校验 `bytes` 与 `sha256`；
- 非法版本/编码/JSON/base64/hash/长度 → `StoreCorruptError`，fail closed；
- 原始字节上限：blob 8 MiB、domain root 64 MiB；超过 fail loud，不做截断；
- 空对象允许。

为什么用 JSON 信封而不是裸文本：

- 平台 `writeText`/`readText` 是文本通道；裸文本无法可靠区分“原始字节恰好是文本”和“二进制”；
- 需要长度/hash 自校验，防止文本通道换行/编码策略改变字节；
- 版本化信封给未来编码留扩展点；
- 代价是 base64 约 +33% 体积和一次编解码；对文本 skill 可接受。

### 1.4 durability 失败模型

纯插件侧只能承诺：

- **进程崩溃/重启安全**：已提交 head 要么完整可见，要么回到上一完整提交；原子 rename 保证不出现半文件。
- **掉电不保证**：平台 `atomic-write` 不 fsync，掉电可能丢失最后一次已确认提交，极端情况下 head 与 object 的持久顺序不保证。

必须明确写入文档与诊断：

- 不宣称 power-loss durable；
- 不把 fsync 包装成“重试”或“补偿”；
- 掉电后的损坏走 fail closed + 恢复指引，不自动猜测。

如果产品要求掉电 durability，纯插件侧无法满足；这是平台存储能力边界，不是本设计可以绕过的。

## 2. IO seam 重设计

### 2.1 FsPort 收敛为文本面

```ts
export interface FsPort {
  readText(path: string): Promise<string | undefined>
  writeTextAtomic(path: string, text: string): Promise<void>
  readBytes(path: string): Promise<Uint8Array | undefined> // read-only: legacy UTF-8 validation
  list(path: string): Promise<readonly string[]>
  remove(path: string): Promise<void>
  exists(path: string): Promise<boolean>
}
```

保留：

- `readBytes`：只读，用于旧数据 UTF-8 校验；绝不用于 store 写入；

删除：

- `writeBytesAtomic`：平台没有公开二进制写，不允许 adapter 变通。

`PlatformFsPort` 只做：

- `readText` → 平台 `fs.readText`；
- `writeTextAtomic` → 平台 `fs.writeText`（依赖平台 atomic rename 语义）；
- 有界 `EPERM`/`EACCES`/`EBUSY` 重试，不伪造 durability；
- 错误映射保留 code。

### 2.2 存储路径

```
<root>/
  head.json
  commits/<commitId>.json
  objects/<sha256>          # 文本 JSON 信封
```

不再有二进制 object 文件、不再有 base64 兼容双读。

## 3. Codec、tree、materialize

### 3.1 Object codec

`StorageObjectCodec` 是唯一编码权威：

```ts
interface StoredObject {
  v: 1
  encoding: 'base64'
  bytes: number
  sha256: string
  data: string
}
```

- `encode(bytes): string`
- `decode(text): Uint8Array`
- 所有校验集中在 codec；`FileStorage`/`MemoryStorage` 不各自解析。

### 3.2 TreeManifest/materialize

- `TreeManifest` 不变：`{ path, blob: { sha256, bytes } }`；
- `materializeTree` 从 store 读原始字节，按 UTF-8 严格解码后 `writeTextAtomic`；
- 非法 UTF-8 是 store 损坏，不是“跳过文件”；
- `treeIsMaterialized` 用 marker 的 commitId/manifestHash 比较（不重读文件）；
- stale 清理、marker 最后写的顺序不变。

### 3.3 SkillFileInput

回到纯文本：

```ts
interface SkillFileInput {
  path: string
  text: string
}
```

删除 `bytes` 分支、删除 buildManifest 的二进制分支、删除迁移二进制 fallback。

## 4. 失败与恢复

### 4.1 进程崩溃

| 崩溃点 | 结果 |
|---|---|
| object 写完、commit 前 | 不可达 object，GC 可删；旧 head 不变 |
| commit 写完、head 前 | 不可达 commit，GC 可删；旧 head 不变 |
| head 原子替换完成 | 新 head 可见；对象已先写 |
| head 替换未完成 | 旧 head 可见 |

恢复：启动 `converge` 校验 head→commit→object，`head` 缺失的 genesis 单提交可恢复；多提交 fail closed。

### 4.2 掉电

- 不保证最后提交；可能 head 存在而 object 缺失；
- 读路径 fail closed，不返回部分状态；
- 恢复指引：从备份恢复，或删除损坏 store、从旧 home 重新导入；
- 不自动“修”head，不猜测对象内容。

### 4.3 不变量修订

| 不变量 | 纯插件侧表述 |
|---|---|
| I2 已确认写可恢复 | 进程崩溃域内：已确认 head 可读；掉电不保证 |
| I3 原子可见 | 是，依赖平台 atomic rename |
| I4 恢复收敛 | 是，进程崩溃域内；掉电进入 fail closed |
| I5 单一权威 | 是：一个 product package、一个 store、一个 IO 面 |
| I8 平台 seam | 是：只用公开文本 fs + 现有注册面，不改平台 |

## 5. 迁移

### 5.1 旧 skill

- 目录内全部文件必须 UTF-8；任一非 UTF-8 → 整条 skill `failed({name, reason: 'binary file is not supported: <path>'})`；
- 不导入二进制 asset，不写替代文件；
- `.history`/`.archive` 仍不导；
- 重复导入按现有 id 跳过；删除后重导用新 opId。

### 5.2 旧 merge/curation

不变：read-only、skip existing、run/report/queue 映射、pending 状态映射。

### 5.3 store 格式迁移

当前还没有生产 store；新格式直接生效，**不做旧二进制 object 兼容**。  
测试库/本地实验库直接删除重建，不写双读兼容层。

## 6. 测试与验收

### 6.1 单元

- 信封 round-trip：空、1 字节、8 MiB 边界、超过上限 fail；
- 损坏：坏 JSON、坏 base64、错 `v`、错 `encoding`、错 `bytes`、错 `sha256`、截断；
- `FileStorage` 只写文本：object 文件内容可被 `readText` 读取，且不是裸二进制；
- tree materialize 只写 UTF-8；非 UTF-8 blob fail closed；
- `FsPort` 编译期无 byte write；只读 `readBytes` 仅用于迁移校验。

### 6.2 迁移

- 纯文本 skill 成功；
- 含二进制 asset 的 skill 整条 failed，store 不留半棵树；
- 重复导入 skip；删除后重导成功；
- report runId/path 校验保持。

### 6.3 故障

- 进程崩溃：after-objects/before-commit/after-commit/before-head/after-head；
- 重开恢复、GC、幂等重放；
- 不声称掉电测试。

### 6.4 真实 host

- 用真实 `NodeFsPort` + profile home 跑 create/read/reopen/GC/import；
- 验证 object 文件是文本信封、head/commit 可读；
- 验证不写任何平台私有路径、不创建第二 IO。

## 7. 被拒绝的替代方案

| 方案 | 拒绝原因 |
|---|---|
| 请求平台加 `writeBytesAtomic`/fsync | 违反纯插件侧约束 |
| 用平台 `storageDomain` 作为唯一介质 | domain 内存按 open 快照，跨进程 writer 不新鲜；不能保证双进程 head |
| 在插件内自写 rename/原子替换 | 第二套原子写 |
| materialize 时把二进制编码成 `.b64` 文件 | 平台 loader 读不到，假支持 |
| store 收二进制、运行时不落地 | 用户看不到 asset，假支持 |
| 裸文本 object 无信封 | 无法可靠校验字节/hash |
| 掉电 durable 的“补偿” | 无 fsync 无法实现，属于虚假承诺 |

## 8. 实施顺序

1. 文档：标记 13 为 Superseded，更新 09/08/10/80 的 I2 表述与“无平台改动”约束；
2. 类型：`FsPort` 文本面、`StorageObjectCodec`、`SkillFileInput` 文本；
3. FileStorage/MemoryStorage：object 信封；
4. materialize/tree：文本写 + 严格 UTF-8；
5. 迁移：去掉二进制导入，含二进制整条 failed；
6. 测试：替换二进制用例，补信封/损坏/边界/fail-closed；
7. 删除 P-ADR-02 的 fail-loud 分支和 `writeBytesAtomic`；
8. 真机 host 验收（仍待 client/release 完成）。

## 9. 验收判据

- [x] `FsPort` 无 `writeBytesAtomic`；只读 `readBytes` 仅用于迁移校验；
- [x] object 文件是文本信封，读回字节 hash/长度一致；
- [x] 所有损坏用例 fail closed；
- [x] 含二进制 skill 整条 `failed`，无部分树；
- [x] 进程崩溃恢复通过（MemoryKernel / FileKernel 故障注入）；
- [ ] 真实 profile home + NodeFsPort 上 create/reopen/GC/import 通过（未接线）；
- [ ] 文档不再要求平台改动，K7/K13 从阻塞项移除，改为失败模型说明；
- [ ] 独立复核 P0=0/P1=0。

## 10. 剩余风险

- base64 体积/CPU：对文本 skill 可接受，设置 8 MiB 上限；
- 掉电可能丢最后一次提交：平台能力边界，文档明示；
- 旧 profile 的二进制 skill 无法迁移：整条 failed，需要用户手工转文本或放弃；
- 大对象一次性读入内存：blob 8 MiB、domain root 64 MiB 上限控制；domain root 超限会 fail transaction，长期需要 activity/history 保留策略；
- `NodeFsPort` 的 rename 是进程崩溃原子；掉电仍不承诺，按 §4.2 处理。
