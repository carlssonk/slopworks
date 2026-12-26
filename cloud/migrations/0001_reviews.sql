-- D1 batches commit a version and all changed records in a single transaction.
-- Two requests reading the same version cannot both make a decision.
CREATE TABLE IF NOT EXISTS versions (version INTEGER PRIMARY KEY);
INSERT OR IGNORE INTO versions VALUES (0);
CREATE TABLE IF NOT EXISTS records (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL CHECK(json_valid(value))
);
