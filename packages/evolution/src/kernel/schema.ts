import { EVENT_TYPES } from '../shared/events.ts'

/**
 * Schema v1 (22 §3 + 24 §1 R1): TEXT PKs are NOT NULL (SQLite rowid tables otherwise accept NULL);
 * every hash column is lowercase sha256 (64 hex, nullable only on nullable FK links); rev/count/
 * size/pid sign CHECKs. `kind` columns stay open sets; `path.kind` is the fixed enum. `run.owner_pid`
 * is `>= 0` because old runs.json pid/owner are optional (import writes 0 for terminal runs); a
 * `running` row must still have `owner_pid > 0` (live claims always use a real pid). Versions unchanged.
 */
export const APPLICATION_ID = 0x45564f4c // "EVOL"
export const SCHEMA_VERSION = 1
export const TABLE_NAMES = [
  'meta',
  'content',
  'run',
  'artifact',
  'tx',
  'path',
  'tx_op',
  'event',
  'proposal',
  'usage',
  'dirty',
] as const

const EVENT_CHECK = EVENT_TYPES.map((t) => `'${t}'`).join(', ')

export const SCHEMA_SQL = `
CREATE TABLE meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

CREATE TABLE content (
  hash TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  text TEXT,
  bytes BLOB,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK ((text IS NULL) <> (bytes IS NULL)),
  CHECK (length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*'),
  CHECK (size >= 0)
);

CREATE TABLE run (
  run_id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  owner_instance TEXT NOT NULL,
  owner_pid INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','succeeded','failed','cancelled','interrupted')),
  lease_expires_at INTEGER NOT NULL,
  stage_dir TEXT,
  result_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (owner_pid >= 0),
  CHECK (status <> 'running' OR owner_pid > 0)
);

CREATE TABLE artifact (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  content_hash TEXT NOT NULL REFERENCES content(hash) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL,
  meta_json TEXT,
  CHECK (length(content_hash) = 64 AND content_hash NOT GLOB '*[^0-9a-f]*')
);

CREATE TABLE tx (
  tx_id TEXT PRIMARY KEY NOT NULL,
  class TEXT NOT NULL CHECK (class IN ('A','B')),
  kind TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT,
  at INTEGER NOT NULL,
  base_rev INTEGER NOT NULL,
  rev INTEGER NOT NULL UNIQUE,
  result_json TEXT,
  proposal_id TEXT REFERENCES proposal(proposal_id) ON DELETE SET NULL,
  run_id TEXT REFERENCES run(run_id) ON DELETE SET NULL,
  undo_of TEXT REFERENCES tx(tx_id) ON DELETE SET NULL,
  migration_ref TEXT,
  CHECK (base_rev >= 0),
  CHECK (rev >= 0)
);

CREATE TABLE path (
  path TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('skill','support','memory','archive','marker')),
  skill_id TEXT,
  content_hash TEXT REFERENCES content(hash) ON DELETE RESTRICT,
  materialized_hash TEXT,
  disk_size INTEGER,
  disk_mtime_ms INTEGER,
  mode INTEGER NOT NULL DEFAULT 420,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0,1)),
  updated_tx TEXT REFERENCES tx(tx_id) ON DELETE SET NULL,
  updated_rev INTEGER NOT NULL,
  CHECK ((deleted = 1 AND content_hash IS NULL) OR (deleted = 0 AND content_hash IS NOT NULL)),
  CHECK (content_hash IS NULL OR (length(content_hash) = 64 AND content_hash NOT GLOB '*[^0-9a-f]*')),
  CHECK (materialized_hash IS NULL OR (length(materialized_hash) = 64 AND materialized_hash NOT GLOB '*[^0-9a-f]*')),
  CHECK (updated_rev >= 0)
);

CREATE TABLE tx_op (
  tx_id TEXT NOT NULL REFERENCES tx(tx_id) ON DELETE RESTRICT,
  seq INTEGER NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('write','delete')),
  path TEXT NOT NULL,
  before_hash TEXT REFERENCES content(hash) ON DELETE RESTRICT,
  after_hash TEXT REFERENCES content(hash) ON DELETE RESTRICT,
  before_mode INTEGER,
  after_mode INTEGER,
  PRIMARY KEY (tx_id, seq),
  CHECK ((op = 'write' AND after_hash IS NOT NULL) OR (op = 'delete' AND before_hash IS NOT NULL AND after_hash IS NULL)),
  CHECK (before_hash IS NULL OR (length(before_hash) = 64 AND before_hash NOT GLOB '*[^0-9a-f]*')),
  CHECK (after_hash IS NULL OR (length(after_hash) = 64 AND after_hash NOT GLOB '*[^0-9a-f]*'))
);

CREATE TABLE event (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_id TEXT NOT NULL REFERENCES tx(tx_id) ON DELETE RESTRICT,
  type TEXT NOT NULL CHECK (type IN (${EVENT_CHECK})),
  actor_type TEXT NOT NULL,
  actor_id TEXT,
  at INTEGER NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE TABLE proposal (
  proposal_id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  plan_json TEXT,
  base_rev INTEGER NOT NULL,
  applicable INTEGER NOT NULL DEFAULT 1 CHECK (applicable IN (0,1)),
  report_artifact_id TEXT REFERENCES artifact(id) ON DELETE SET NULL,
  run_id TEXT REFERENCES run(run_id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','applied','stale','rejected','cancelled')),
  created_by_type TEXT NOT NULL,
  created_by_id TEXT,
  created_at INTEGER NOT NULL,
  decided_by_type TEXT,
  decided_by_id TEXT,
  decided_at INTEGER,
  applied_tx TEXT REFERENCES tx(tx_id) ON DELETE SET NULL,
  reason TEXT,
  CHECK (status <> 'pending' OR applicable = 0 OR plan_json IS NOT NULL),
  CHECK (applicable = 1 OR plan_json IS NULL),
  CHECK (applicable = 1 OR report_artifact_id IS NOT NULL OR status IN ('stale','cancelled','rejected')),
  CHECK (status <> 'pending' OR applicable = 1 OR report_artifact_id IS NOT NULL),
  CHECK (base_rev >= 0)
);

CREATE TABLE usage (
  key TEXT NOT NULL,
  window TEXT NOT NULL DEFAULT 'all',
  count INTEGER NOT NULL DEFAULT 0,
  meta_json TEXT,
  updated_tx TEXT REFERENCES tx(tx_id) ON DELETE SET NULL,
  updated_rev INTEGER,
  PRIMARY KEY (key, window),
  CHECK (count >= 0),
  CHECK (updated_rev IS NULL OR updated_rev >= 0)
);

CREATE TABLE dirty (
  path TEXT PRIMARY KEY NOT NULL,
  before_hash TEXT REFERENCES content(hash) ON DELETE RESTRICT,
  after_hash TEXT REFERENCES content(hash) ON DELETE RESTRICT,
  op TEXT NOT NULL CHECK (op IN ('write','delete')),
  mode INTEGER,
  tx_id TEXT NOT NULL REFERENCES tx(tx_id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL,
  CHECK ((op = 'write' AND after_hash IS NOT NULL) OR (op = 'delete' AND before_hash IS NOT NULL AND after_hash IS NULL)),
  CHECK (before_hash IS NULL OR (length(before_hash) = 64 AND before_hash NOT GLOB '*[^0-9a-f]*')),
  CHECK (after_hash IS NULL OR (length(after_hash) = 64 AND after_hash NOT GLOB '*[^0-9a-f]*'))
);

CREATE INDEX path_kind ON path(kind, deleted);
CREATE INDEX path_skill ON path(skill_id);
CREATE INDEX path_deleted_rev ON path(deleted, updated_rev);
CREATE INDEX tx_run ON tx(run_id);
CREATE INDEX tx_proposal ON tx(proposal_id);
CREATE INDEX tx_at ON tx(at);
CREATE INDEX tx_op_path ON tx_op(path);
CREATE INDEX event_type_at ON event(type, at);
CREATE INDEX event_tx ON event(tx_id);
CREATE INDEX event_at ON event(at);
CREATE INDEX proposal_status ON proposal(status);
CREATE INDEX proposal_kind ON proposal(kind, status);
CREATE INDEX proposal_run ON proposal(run_id);
CREATE INDEX run_status ON run(status, lease_expires_at);
CREATE INDEX run_updated ON run(updated_at);
CREATE UNIQUE INDEX run_active ON run(kind, key) WHERE status = 'running';
CREATE INDEX artifact_kind ON artifact(kind);
CREATE INDEX artifact_created ON artifact(created_at);
CREATE INDEX content_created ON content(created_at);
`
