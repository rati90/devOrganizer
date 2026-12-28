import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

ITEM_ORDER = PROJECT_ORDER = "ORDER BY position IS NULL, position, id"
DB_DIR = Path(__file__).resolve().parents[2] / "db"


def path():
    return Path(os.environ.get("DEVORG_DB", DB_DIR / "data" / "devorganizer.db"))


@contextmanager
def connect():
    path().parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path())
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    try:
        with con:
            yield con
    finally:
        con.close()


def migrate(con):
    """Bring a database made by an earlier version up to schema.sql."""
    def columns(table):
        return {r["name"] for r in con.execute(f"PRAGMA table_info({table})")}
    if "headers" not in columns("items"):
        con.execute("ALTER TABLE items ADD COLUMN headers TEXT NOT NULL DEFAULT '[]'")
    if "archived" not in columns("items"):
        con.execute("ALTER TABLE items ADD COLUMN archived INTEGER NOT NULL DEFAULT 0")
    if "position" not in columns("items"):
        con.execute("ALTER TABLE items ADD COLUMN position INTEGER")
    if "position" not in columns("projects"):
        con.execute("ALTER TABLE projects ADD COLUMN position INTEGER")
    if "path" not in columns("items"):
        con.execute("ALTER TABLE items ADD COLUMN path TEXT NOT NULL DEFAULT ''")
    if "status" not in columns("projects"):
        con.execute("ALTER TABLE projects ADD COLUMN status TEXT NOT NULL DEFAULT ''")
        con.execute("ALTER TABLE projects ADD COLUMN checklist TEXT NOT NULL DEFAULT '[]'")
    if "favorite" not in columns("projects"):
        con.execute("ALTER TABLE projects ADD COLUMN favorite INTEGER")
    if "archived" not in columns("projects"):
        con.execute("ALTER TABLE projects ADD COLUMN archived INTEGER NOT NULL DEFAULT 0")
    if "notes" in columns("projects"):  # one text per project became many pages
        con.execute("INSERT INTO pages (project_id, title, body) SELECT id, 'Notes', notes FROM projects WHERE trim(notes) <> ''")
        con.execute("ALTER TABLE projects DROP COLUMN notes")


def init():
    with connect() as con:
        con.executescript((DB_DIR / "schema.sql").read_text(encoding="utf-8"))
        migrate(con)
