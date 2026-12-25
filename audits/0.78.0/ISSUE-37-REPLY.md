# Issue 37 回复存档

- Issue: https://github.com/lmzhen/dsh-evolution/issues/37
- Posted comment: https://github.com/lmzhen/dsh-evolution/issues/37#issuecomment-8053578058 (2026-12-25)
- 状态：已回复并请 reporter 在 rc.5 Desktop 确认；issue 保持 open 待其反馈。

---

**0.78.0 is now published for DSH `0.3.0-rc.5`** (2026-12-25), with no version exemption required.

- npm dist-tags after publication: **`next = 0.78.0`**, **`latest = 0.77.0`**. `0.77.0` stays on `latest` because DSH's npm `latest` is still `0.3.0-rc.4`; `0.78.0` targets `0.3.0-rc.5` and is published under `next`. All three packages (`@lmzhen/dsh-evolution`, `-all`, `-host`) are `0.78.0` with `engines.dsh: "0.3.0-rc.5"` — meta-bundle and the `0.78.0`-pinned leaf agree.
- Release CI: [run 51708157351](https://github.com/lmzhen/dsh-evolution/actions/runs/51708157351) — build and OIDC/publish jobs both `success`, provenance/attestations present.

### Install on rc.5 (please pin the version or use `@next`)

```bash
# rc.5 desktop/web profile — replaces the incompatible 0.75.0/0.77.0 install
dsh plugin --profile web add @lmzhen/dsh-evolution-all@0.78.0
# or, for the host-only bundle:
dsh plugin --profile web add @lmzhen/dsh-evolution-host@0.78.0
```

or `@lmzhen/dsh-evolution-all@next` / `@lmzhen/dsh-evolution-host@next`. Restart the host afterwards. If the plugin manager shows `latest` / `0.77.0` as the newest version, specify `0.78.0` explicitly. **On DSH `0.3.0-rc.4`, stay on `@0.77.0`** (`latest` remains compatible with rc.4).

### About the range vs. exact pin

I kept the family's existing exact-cohort policy instead of switching to `^0.3.0-rc.5` (or `^0.3.0-rc.4`): the project only declares the exact platform releases that were built and tested. With `includePrerelease`, a caret would also admit untested rc.6 / `0.3.0` final builds. So support is split by platform line: **rc.4 → 0.77.0**, **rc.5 → 0.78.0**. Once DSH rc.5 becomes npm `latest`, I'll promote `0.78.0` to `latest` (or ship the next line) — rc4 users are not left on an incompatible latest in the meantime.

### What I checked

- **rc.4 → rc.5 surface diff**: 450 `package.json` files change version only; the other 22 files are limited to `tool-pwsh`, `ui-tool` terminal card/sample, webworker fixtures/tests, snapshots and an e2e preview test. The platform packages the family consumes are unchanged in code; no business-logic change was needed in the plugin (only platform/version declarations, contract anchors/constants, comments/tests/docs/ledger).
- **Rebuilt against the exact rc.5 tag** (`dsh-v0.3.0-rc.5`, commit `42235f12`): 626 tests / 626 pass / 0 skipped; G01–G08 8/8 PASS (incl. G05 live 12 anchors against rc.5, G07 25/25 mutations, G08 3/3 tarballs with all=12 / host=8 rows).
- **Fresh install from the public registry on rc.5** (fresh homes, real rc5 CLI, **no `allow-version` exemption**): `all@0.78.0` and `host@0.78.0` both exit 0; installed runtime/all (or runtime/host) `0.78.0` plus `dsh-atomic-write@0.3.0-rc.5` / `dsh-error@0.3.0-rc.5`; `--dump-config` = 1452 / 1435 lines, 0 diff against rc.4 fresh installs (12 / 8 rows).
- **Registry bytes**: each registry tarball matches the CI `evolution-dist` artifact byte-for-byte (runtime 837,849 B, all 5,308 B, host 4,153 B).
- **Real Web acceptance on rc.5**: registry-fresh `all` home on the rc5 host — empty Vault first open of 技能库 shows the empty state (0 skills, no read error); with a clean seeded Vault (copied `state.db`/skills only, no `-shm`/`-wal`), the changes-preview / skill-detail Chrome acceptance passes **29/29**, 0 console errors, 57 API requests, real longtask max 77 ms. Registry-fresh `host` bundle starts on rc5 (HTTP 200 on the token page; host loads no client UI). All evidence is in `audits/0.78.0/` (release evidence: `audits/0.78.0/RELEASE-EVIDENCE.md`), reviewed independently (R3 GO, P0=0 / P1=0: `audits/release-0.78.0/`).
- **Scope**: I did not re-run settings/configForms, live model tool calls, PTC/aux-review, migration, or the Desktop app on rc.5; 29/29 covers changes preview and skill detail only. Desktop is still unverified by us. A one-off first-load skills `读取失败` seen during an early lab run (copied SQLite `-shm`/`-wal`, non-final cached leaf) did not reproduce on the byte-verified candidate clean install or on registry-fresh clean Vault (empty or seeded); root cause remains unlocated and it is recorded in the evidence.

The `0.76.0` aux-review `source` fix and `0.77.0` changes are included in `0.78.0`, so upgrading from `0.75.0` gets those as well. If you can try `0.78.0` on your rc.5 Desktop and report whether the upgrade and the live aux-review verification work, I'll leave this issue open for your confirmation — please include any console/host log if the first 技能库 open shows the read error.
