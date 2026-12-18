export const SCHEMA_VERSION = 2
export const APPLICATION_ID = 0x45563230
export const REQUIRED_TABLES = [
  'meta', 'objects', 'commits', 'events', 'proposals', 'runs', 'read_evidence', 'requests',
] as const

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
  request_id TEXT
);
CREATE UNIQUE INDEX commits_request_id ON commits(request_id) WHERE request_id IS NOT NULL;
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
  blob TEXT NOT NULL,
  via TEXT NOT NULL,
  at INTEGER NOT NULL,
  last_seq INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY(actor, blob)
);
CREATE TABLE requests(
  request_id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`
