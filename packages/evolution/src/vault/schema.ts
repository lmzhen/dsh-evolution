export const SCHEMA_VERSION = 5
export const APPLICATION_ID = 0x45563230
export const REQUIRED_TABLES = [
  'meta', 'objects', 'commits', 'events', 'proposals', 'runs', 'read_evidence', 'requests',
  'meta_state', 'usage_state', 'artifact_state', 'state_tx', 'tx_meta',
] as const

/** v3 current-state projection tables. Written in the same transaction as their source events. */
export const STATE_PROJECTION_SQL = `
CREATE TABLE IF NOT EXISTS meta_state(
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS usage_state(
  key TEXT NOT NULL,
  window TEXT NOT NULL,
  count INTEGER NOT NULL,
  meta TEXT,
  updated_tx TEXT,
  updated_rev INTEGER,
  PRIMARY KEY(key, window)
);
CREATE TABLE IF NOT EXISTS artifact_state(
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  meta TEXT
);
CREATE INDEX IF NOT EXISTS artifact_state_created_at ON artifact_state(created_at DESC, id DESC);
CREATE TABLE IF NOT EXISTS state_tx(
  seq INTEGER PRIMARY KEY,
  tx_id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  actor TEXT NOT NULL,
  at INTEGER NOT NULL,
  rev INTEGER NOT NULL,
  run_id TEXT,
  result TEXT NOT NULL,
  base_revision INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS state_tx_rev ON state_tx(rev);
CREATE TABLE IF NOT EXISTS tx_meta(
  commit_id TEXT PRIMARY KEY,
  meta TEXT NOT NULL
);
`

export const SCHEMA_SQL = `
CREATE TABLE meta(
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE objects(
  blob TEXT PRIMARY KEY,
  bytes BLOB NOT NULL,
  size INTEGER NOT NULL,
  kind TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE commits(
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  parent_id TEXT,
  parent_seq INTEGER,
  manifest TEXT NOT NULL,
  changes TEXT NOT NULL,
  actor TEXT NOT NULL,
  origin TEXT NOT NULL,
  intent TEXT NOT NULL,
  summary TEXT NOT NULL,
  reason TEXT,
  created_at INTEGER NOT NULL,
  request_id TEXT,
  global_rev INTEGER NOT NULL
);
CREATE UNIQUE INDEX commits_request_id ON commits(request_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX commits_global_rev ON commits(global_rev);
CREATE TABLE events(
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  actor TEXT NOT NULL,
  commit_id TEXT,
  payload TEXT NOT NULL
);
CREATE TABLE proposals(
  id TEXT PRIMARY KEY,
  base INTEGER NOT NULL,
  changes TEXT NOT NULL,
  intent TEXT NOT NULL,
  summary TEXT NOT NULL,
  reason TEXT,
  actor TEXT NOT NULL,
  origin TEXT NOT NULL,
  policy TEXT NOT NULL,
  state TEXT NOT NULL,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  decided_by TEXT,
  commit_id TEXT,
  decided_reason TEXT
);
CREATE TABLE runs(
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  actor TEXT NOT NULL,
  origin TEXT,
  session_id TEXT,
  timeout_at INTEGER,
  trigger TEXT,
  input TEXT,
  result TEXT,
  proposal_ids TEXT,
  child_session_id TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  error TEXT
);
CREATE TABLE read_evidence(
  actor TEXT NOT NULL,
  resource TEXT NOT NULL,
  blob TEXT NOT NULL,
  via TEXT NOT NULL,
  at INTEGER NOT NULL,
  last_seq INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY(actor, resource, blob)
);
CREATE TABLE requests(
  request_id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  result TEXT NOT NULL,
  payload_hash TEXT,
  created_at INTEGER NOT NULL
);
` + STATE_PROJECTION_SQL
