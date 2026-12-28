-- Runs at every start, so each statement must be safe to repeat.
CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    area TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    checklist TEXT NOT NULL DEFAULT '[]',  -- JSON: [{"title": ..., "done": ...}]
    favorite INTEGER,  -- place among the favorites; NULL if not one
    archived INTEGER NOT NULL DEFAULT 0,  -- 1: kept, but not on the board or in the panel
    position INTEGER  -- place on the board; NULL (never moved) comes last
);
CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY,
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'service',
    env TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    path TEXT NOT NULL DEFAULT '',  -- folder on this computer, for code; url is then the Git remote, or the same path
    headers TEXT NOT NULL DEFAULT '[]',  -- JSON, for API requests; secrets only as ${NAME}
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,  -- 1: kept in its project, but folded away
    open_count INTEGER NOT NULL DEFAULT 0,
    last_opened TEXT,
    position INTEGER  -- place in its project; NULL (never moved) comes last
);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL  -- JSON
);
CREATE TABLE IF NOT EXISTS logos (
    project_id INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    mime TEXT NOT NULL,  -- '' means the person removed it: do not fetch one again by itself
    data BLOB NOT NULL,
    source TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS pages (
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS queries (  -- saved SQL; the app never runs it
    id INTEGER PRIMARY KEY,
    project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS queries_project ON queries(project_id);
CREATE INDEX IF NOT EXISTS pages_project ON pages(project_id);
CREATE INDEX IF NOT EXISTS items_project ON items(project_id);
