#!/usr/bin/env node
// gen-test-lines.mjs (G3): write the platform-coupling registry FROM THE VERIFIER OUTPUT.
// It owns no scan of its own: the candidate set has exactly one implementation
// (verify-test-lines.mjs --full), so the two sides cannot drift apart again.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { writeFileAtomic } from "./lib-atomic-write.mjs";
import { join, relative } from "node:path";
import { REPO_ROOT } from "./lib-env.mjs";
import { familyVersion as readFamilyVersion } from "./lib-family-version.mjs";

const ROOT = process.argv[2] ?? REPO_ROOT;
const scriptsRoot = existsSync(join(ROOT, "packages", "scripts")) ? join(ROOT, "packages", "scripts") : join(ROOT, "scripts")
const raw = execFileSync("node", [join(scriptsRoot, "verify-test-lines.mjs"), ROOT, "--full"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const reading = JSON.parse(raw.slice(raw.indexOf("{")));
// The registry is a debt with a due version: the first minor after the family
// version that produced it. A literal from the last release expired the whole
// registry the moment the version was bumped.
const familyVersion = readFamilyVersion(ROOT, REPO_ROOT) ?? JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")).version;
const [familyMajor, familyMinor] = familyVersion.split(".");
// The registry is produced before the release bump, so its first valid expiry is the
// release AFTER the next minor (0.65 tree -> 0.66 release -> 0.67 debt due).
const expiry = familyMajor + "." + String(Number(familyMinor) + 2) + ".0";
const rows = [];
const seen = new Set();
for (const c of reading.fullCandidates ?? []) {
  const key = c.file + "::" + c.id;
  if (seen.has(key)) continue;
  seen.add(key);
  const owner = (c.file.match(/packages\/([^/]+)\//) ?? [])[1] ?? "scripts";
  const expectLine = c.kind === "platform" || c.kind === "testkit" ? "both" : "local";
  rows.push({ spec: c.file, id: c.id, kind: c.kind, expectLine, status: "expected", reasonRef: c.file + ":1", expiry, owner });
}
const payload = { generatedBy: "gen-test-lines.mjs", measuredAt: reading.measuredAt, tree: reading.tree, specDigest: reading.specDigest, testLines: rows };
writeFileAtomic(join(scriptsRoot, "family-test-lines.json"), JSON.stringify(payload, null, 2) + "\n", "utf8");
console.log(JSON.stringify({ wrote: relative(process.cwd(), join(scriptsRoot, "family-test-lines.json")), candidates: reading.candidates, entries: rows.length, tree: reading.tree }));
