# P-ADR-02：平台二进制原子写与 durable write 公开 seam（已作废）

- 状态：**Superseded by [14-pure-plugin-side-architecture.md](14-pure-plugin-side-architecture.md)**
- 作废原因：本插件是纯插件侧方案，不得修改平台源码、不得要求新增平台公开 API、不得 fork 平台原语。下文只保留为历史证据，不再作为阻塞项或实施依据。
- 历史范围：`@deepseek-ai/dsh-fs`、`dsh-fs-local`、`@deepseek-ai/dsh-atomic-write`
- 关联：09 §3.6/§4.3、10 §4.6/§11.4、06-platform-seam、K7/K13

## 1. 问题

新 store 的 `FileKernel` 需要两类平台能力：

1. **二进制原子写**：`objects/<sha256>` 必须逐字节写入；当前平台公开 `FileSystem` 只有 `readBytes`，没有 `writeBytes`。
2. **durable 写入**：`head.json`/`commits/*.json` 的原子替换需要 fsync 语义；当前 `@deepseek-ai/dsh-atomic-write` 明确「Crash durability (fsync) is out of scope」。

`PlatformFsPort.writeBytesAtomic` 现在在平台缺少 `writeBytes` 时抛 `P-ADR-02`，这是有意的 fail-loud，不是兼容层。插件内不得用 base64/文本写/自写 rename 绕过。

## 2. 证据

- `D:\dsh\harness-rc5\packages\fs\fs\src\index.ts`：`FileSystem` 有 `readBytes`，公开写面只有 `writeText`/`editText`。
- `D:\dsh\harness-rc5\packages\fs\fs-local\src\index.ts`：本地实现同样没有二进制写。
- `D:\dsh\harness-rc5\packages\util\atomic-write\src\index.ts:75`：注释明确 fsync 不在范围内；`:85` TODO 指向 settings-atomic-durability。
- 新包 `packages/evolution/src/kernel/platform.ts`：`writeBytesAtomic` 缺能力时抛错；`writeTextAtomic` 只做 bounded EPERM/EACCES/EBUSY 重试，不伪造 durability。

## 3. 需要上游补的 seam

### 3.1 二进制原子写

在 `FileSystem` 增加公开方法（命名待上游定，建议 `writeBytesAtomic`）：

```ts
writeBytesAtomic(path: string, bytes: Uint8Array): Promise<void>
```

语义：

- 目标路径要么旧内容，要么完整新内容，不能半写；
- 失败不得留下可被读到的部分文件；
- 不要求 fsync（fsync 是下一节独立能力）；
- 所有 `FileSystem` 实现必须实现；不允许可选后由调用方猜能力。

### 3.2 durable write

在 `@deepseek-ai/dsh-atomic-write` 增加显式 durable 模式（或独立函数），至少：

- 写临时文件；
- `fsync(file)`；
- rename；
- `fsync(dir)`（平台允许时）；
- 返回可区分的 durability 结果/错误。

不能把 `writeText` 的默认语义静默升级为 fsync；需要显式调用点，避免所有插件写都被拖慢。

### 3.3 错误映射

平台错误应保留 `ENOSPC`/`EACCES`/`EPERM`/`EIO` 等 code，插件只做有界重试，不做二次原子写。

## 4. 新包接线

上游 seam 落地后：

1. `PlatformFsPort.resolve` 不再特殊拒绝 `writeBytesAtomic`；
2. `writeTextAtomic` 对 head/commit 使用 durable 模式（若平台提供），object 写入使用二进制原子写；
3. 删除 `P-ADR-02` fail-loud 分支，保留能力检测用于诊断而不是降级；
4. 故障注入新增：写 bytes 后崩溃、rename 前崩溃、fsync 前崩溃、reopen 后 head/object 一致。

## 5. 回退

- 上游未落地前：`FileKernel` 不得接真实宿主；`PlatformFsPort` 继续 fail loud。
- 若上游只提供二进制写、不提供 fsync：可以接真实 host 的读/写，但 **K7 仍开放**，不能宣称 power-loss durable；release 仍阻塞。
- 若上游拒绝两项：由用户明确 DEFERRED（owner/reason/expiry/判据），并写回 80 ledger；在此之前不发布。

## 6. 验收判据

- [ ] 平台 `FileSystem` 有公开二进制原子写，所有实现通过契约测试；
- [ ] atomic-write 有显式 durable 模式并通过 fsync 崩溃测试；
- [ ] `PlatformFsPort` 不再走 P-ADR-02 分支；
- [ ] 新包 FileKernel 在真实 `ctx.fs` 上创建/重开/GC/import 通过；
- [ ] 双进程无锁读 + 崩溃恢复测试通过；
- [ ] K7/K13 从 P1 清单移除，10/80 同步更新。
