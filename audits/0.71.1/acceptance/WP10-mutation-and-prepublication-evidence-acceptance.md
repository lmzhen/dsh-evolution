# WP10 验收：G07 锚点刷新与发布前证据边界

- 日期：2026-12-20；设计：[WP10-mutation-and-prepublication-evidence.md](../design/WP10-mutation-and-prepublication-evidence.md)
- 状态：**G07 PASS；发布前门禁矩阵 8 PASS / 4 CANNOT-DECIDE / 0 FAIL；未发布**

## 修改

- `scripts/verify-mutations.mjs`：
  - `platform.own-pid-lock` → `platform.with-lock-busy`：针对 `src/platform/node-io.ts` 的 FILE_LOCK_TIMEOUT→HOME_BUSY 映射做变异；锚定 `tests/vault/locking.test.ts`。
  - `gate.structure-import-matrix`：注入改为 domain 导入现有 `platform/node-io.ts`，触发真实 IMPORT_EDGE。
  - `EXPECTED_ANCHORS` 保持 24。
- `evidence/fresh-profile.json`（0.71.0 真实历史证据）→ `evidence/0.71.0-fresh-profile.json`，补 `archivedFor: "0.71.0"` 与不适用于 0.71.1 的说明；未更改旧版本/来源/安装事实，未伪造 0.71.1 证据。

## 门禁证据

最终单次完整矩阵：`wp10-gates-final-matrix.json`、`wp10-gates-final-matrix.log`

| Gate | 结果 |
|---|---|
| G01 verify-budget | PASS |
| G02 verify-structure | PASS |
| G03 verify-generated | PASS |
| G04 verify-expiry | PASS |
| G05 verify-platform-contract | PASS |
| G06 verify-parity | PASS |
| G07 verify-mutations | PASS（24/24 killed，behaviour 14，gate 10，failed 0） |
| G08 verify-release-artifacts | CANNOT-DECIDE（尚无 0.71.1 发布 dist 产物） |
| G09 verify-published | CANNOT-DECIDE（无发布物、未发布、无 0.71.1 fresh profile；旧 0.71.0 证据不再误判） |
| G10 verify-tag-evidence | PASS |
| G11 verify-release-evidence | CANNOT-DECIDE（缺 release-evidence/真实真机与独立复核） |
| G12 verify-review | CANNOT-DECIDE（缺独立 review record） |

summary：rowsSelected12、implementedPass8、fail0、cannotDecide4、contract0、exit2（CANNOT-DECIDE 不是绿色，也未伪造通过）。

## 回归与预算

- 本轮仅改门禁脚本与归档历史证据，未改产品源码；不冒报全量重跑。上一轮产品全量 597/597 pass 证据保持 `wp10-gates-full3.log`。
- 相邻复验 G01/G03/G10 PASS（`wp10-g07-adjacent.json`）。
- `verify-budget --json`：exit0、violations=[]（`wp10-g07-budget.json`）；`src.shared 2,685/2,712`、`src.platform 3,997/4,000`、`src.total 40,557/50,000`、`tests.lines 22,128/55,000`、`scripts.lines 7,979/8,000`；diff check 0。

## 剩余

- G08：构建真实 0.71.1 三包并校验产物；G09：发布后 fresh registry profile（不可自证）；G11：release-evidence + 真机 + 独立复核；G12：独立 reviewer 7轴回执。目标未完成，不 release/tag/push。
