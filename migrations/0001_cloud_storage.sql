CREATE TABLE IF NOT EXISTS documents (
  hash TEXT PRIMARY KEY,
  academic_year INTEGER NOT NULL CHECK (academic_year BETWEEN 100 AND 200),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE TABLE IF NOT EXISTS workspace (
  id TEXT PRIMARY KEY CHECK (id = 'school'),
  revision INTEGER NOT NULL DEFAULT 0,
  manifest_json TEXT,
  updated_at TEXT
);
INSERT INTO workspace (id, revision) VALUES ('school', 0) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS workspace_history (
  revision INTEGER PRIMARY KEY,
  manifest_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS retain_workspace_history AFTER UPDATE ON workspace
WHEN NEW.manifest_json IS NOT NULL
BEGIN
  INSERT INTO workspace_history (revision, manifest_json, updated_at)
  VALUES (NEW.revision, NEW.manifest_json, NEW.updated_at);
  DELETE FROM workspace_history WHERE revision <= NEW.revision - 20;
END;
CREATE TRIGGER IF NOT EXISTS cleanup_unused_documents AFTER UPDATE ON workspace
WHEN NEW.revision % 10 = 0
BEGIN
  DELETE FROM documents
  WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')
  AND hash NOT IN (
    SELECT node.value FROM workspace, json_tree(workspace.manifest_json) AS node
    WHERE node.key IN ('hash', 'stateHash')
    UNION
    SELECT node.value FROM workspace_history, json_tree(workspace_history.manifest_json) AS node
    WHERE node.key IN ('hash', 'stateHash')
  );
END;
