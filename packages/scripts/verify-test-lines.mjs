#!/usr/bin/env node
// verify-test-lines.mjs (G3): the ORACLE for platform coupling in family specs.
//
// The candidate set is produced by scanning spec imports, never by a hand list (R68). Two-way
// reconciliation against family-test-lines.json:
//   actualOnly   = scanned but not registered  -> red in enforcing mode
//   declaredOnly = registered but not scanned  -> red in enforcing mode (zombie registration)
// Default is --report (observation): it prints the counts and exits 0. --strict enforces.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { PACKAGES_ROOT, REPO_ROOT } from "./lib-env.mjs";
import { familyVersion as readFamilyVersion } from "./lib-family-version.mjs";

const ROOT = process.argv[2] ?? REPO_ROOT;
const STRICT = process.argv.includes("--strict");
const FAMILY = /^@deepseek-ai\/dsh-evolution-/;
const PLATFORM = /^@deepseek-ai\/dsh-(?!evolution-)/;
const TESTKIT = /^@deepseek-ai\/dsh-[\w-]*testkit/;

const specFiles = [];
const SPEC_FILE = /\.(?:spec|test)\.(?:ts|tsx|mts|cts)$/;
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === "archive" || e.name === "lib" || e.name === "dist") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (SPEC_FILE.test(e.name)) specFiles.push(p);
  }
};
const familyLayout = existsSync(join(ROOT, "evolution-core", "package.json"));
const scanRoot = familyLayout ? ROOT : join(ROOT, "packages");
walk(scanRoot);

// Line endings are a checkout artifact, not test identity: the registry is
// generated on Windows (CRLF) and verified on Linux CI (LF). Normalize before
// hashing so the digest names the spec content, not the working tree.
const candidates = [];
const candidatePaths = new Map();
for (const f of specFiles) {
  const text = readFileSync(f, "utf8");
  for (const m of text.matchAll(/(?:from\s+)?["'](@deepseek-ai\/[^"']+)["']/g)) {
    const id = m[1];
    if (FAMILY.test(id)) continue;
    const kind = TESTKIT.test(id) ? "testkit" : PLATFORM.test(id) ? "platform" : null;
    if (kind === null) continue;
    const file = (familyLayout ? "packages/" : "") + relative(ROOT, f).split("\\").join("/");
    candidates.push({ file, id, kind });
    candidatePaths.set(file, f);
  }
}

// The digest covers only specs that actually carry platform/testkit imports: extra local
// specs and archive copies must not change the registry identity, while a changed candidate
// still invalidates the stamp. candidatePaths maps the layout-neutral name back to bytes.
const specDigest = createHash("sha256").update([...candidatePaths.keys()].sort().map((file) => file + "\u0000" + readFileSync(candidatePaths.get(file), "utf8").replace(/\r\n/g, "\n")).join("\u0000")).digest("hex");
let tree = "unknown";
try { tree = execFileSync("git", ["-C", ROOT, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim(); } catch {}
const registryPath = familyLayout
  ? join(ROOT, "scripts", "family-test-lines.json")
  : join(ROOT, "packages", "scripts", "family-test-lines.json");
const registry = existsSync(registryPath) ? JSON.parse(readFileSync(registryPath, "utf8")) : { testLines: [] };
const STATUSES = ["pending", "expected", "ci-only"];
const EXPECT_LINES = ["unknown", "local", "ci", "both"];
const fieldViolations = [];
for (const [i, e] of (registry.testLines ?? []).entries()) {
  for (const f of ["spec", "id", "expectLine", "status", "reasonRef", "expiry", "owner"]) {
    if (typeof e?.[f] !== "string" || e[f].trim() === "") fieldViolations.push({ index: i, spec: e?.spec ?? "?", field: f, why: "missing-or-empty" });
  }
  // SC1c-12: a malformed expiry used to fall through `versionOf` and never
  // expire. The field is required above; it must also be a concrete version.
  if (typeof e?.expiry === "string" && !/^\d+\.\d+\.\d+/.test(e.expiry.trim())) {
    fieldViolations.push({ index: i, spec: e.spec, field: "expiry", why: "not-a-version:" + e.expiry });
  }
  if (typeof e?.status === "string" && !STATUSES.includes(e.status)) fieldViolations.push({ index: i, spec: e.spec, field: "status", why: "not-in-closed-set:" + e.status });
  if (typeof e?.expectLine === "string" && !EXPECT_LINES.includes(e.expectLine)) fieldViolations.push({ index: i, spec: e.spec, field: "expectLine", why: "not-in-closed-set:" + e.expectLine });
  if (e?.expectLine === "unknown") fieldViolations.push({ index: i, spec: e.spec, field: "expectLine", why: "unassigned" });
  if (e?.status === "pending") fieldViolations.push({ index: i, spec: e.spec, field: "status", why: "pending-not-enforcing" });
}
const versionOf = (raw) => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(raw));
  return m === null ? undefined : [Number(m[1]), Number(m[2]), Number(m[3])];
};
const familyVersion = versionOf(readFamilyVersion(PACKAGES_ROOT, REPO_ROOT));
const expiredEntries = (registry.testLines ?? []).filter((entry) => {
  const expiry = versionOf(entry?.expiry);
  if (expiry === undefined || familyVersion === undefined) return false;
  for (let i = 0; i < 3; i += 1) {
    if (familyVersion[i] > expiry[i]) return true;
    if (familyVersion[i] < expiry[i]) return false;
  }
  return true;
});
const staleTree = (() => {
  if (typeof registry.specDigest === 'string' && registry.specDigest !== '') {
    // Layout-neutral: the mirror and the CI overlay have different relative paths,
    // but identical spec bytes. The digest is the authority; the commit is only a label.
    return registry.specDigest === specDigest ? [] : ['spec digest changed after the registry tree'];
  }
  if (typeof registry.tree !== 'string' || registry.tree === '' || registry.tree === 'unknown') return ['registry has no measured tree'];
  if (registry.tree === tree) return [];
  try {
    const changed = execFileSync('git', ['-C', ROOT, 'diff', '--name-only', registry.tree + '..' + tree, '--', 'packages'], { encoding: 'utf8' })
      .split('\n').filter((line) => SPEC_FILE.test(line));
    return changed.length === 0 ? [] : changed.slice(0, 5).map((file) => file + ': spec changed after the registry tree');
  } catch (error) {
    return ['cannot compare registry tree: ' + (error instanceof Error ? error.message : String(error))];
  }
})();
const declared = new Set((registry.testLines ?? []).map((e) => e.spec + "::" + e.id));
const seen = new Set(candidates.map((c) => c.file + "::" + c.id));
const actualOnly = candidates.filter((c) => !declared.has(c.file + "::" + c.id));
const declaredOnly = [...declared].filter((k) => !seen.has(k));
const byKind = candidates.reduce((a, c) => ({ ...a, [c.kind]: (a[c.kind] ?? 0) + 1 }), {});

console.log(JSON.stringify({
  measuredAt: new Date().toISOString(),
  tree,
  specDigest,
  command: "node packages/scripts/verify-test-lines.mjs " + ROOT + (STRICT ? " --strict" : ""),
  specsScanned: specFiles.length,
  candidates: candidates.length,
  byKind,
  registered: declared.size,
  actualOnly: actualOnly.length,
  declaredOnly: declaredOnly.length,
  fieldViolations: fieldViolations.length,
  expired: expiredEntries.length,
  sampleExpired: expiredEntries.slice(0, 5).map((e) => e.spec + '::' + e.id),
  staleTree: staleTree.length,
  sampleStaleTree: staleTree.slice(0, 5),
  sampleFieldViolations: fieldViolations.slice(0, 5),
  mode: STRICT ? "strict" : "report",
  fullCandidates: process.argv.includes("--full") ? candidates : undefined,
  sampleActualOnly: actualOnly.slice(0, 5),
  sampleDeclaredOnly: declaredOnly.slice(0, 5),
}, null, 2));
if (STRICT && (actualOnly.length > 0 || declaredOnly.length > 0 || fieldViolations.length > 0 || expiredEntries.length > 0 || staleTree.length > 0)) process.exit(1);
