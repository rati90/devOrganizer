"""Copy the database once a day into backups/ next to it, and keep the newest ones."""
import logging
import os
import re
import sqlite3
import threading
from contextlib import closing
from datetime import date

from . import db

KEEP = 14
NAME = re.compile(r"devorganizer-\d{4}-\d\d-\d\d\.db")
log = logging.getLogger("uvicorn.error")


def folder():
    return db.path().parent / "backups"


def existing():
    """Newest first. Only files this module made, so nothing else is ever deleted."""
    if not folder().is_dir():
        return []
    return sorted((f for f in folder().iterdir() if NAME.fullmatch(f.name)), key=lambda f: f.name, reverse=True)


def run_if_due(today=None):
    target = folder() / f"devorganizer-{today or date.today():%Y-%m-%d}.db"
    if target.exists() or not db.path().exists():
        return False
    folder().mkdir(exist_ok=True)
    part = target.with_suffix(".part")
    part.unlink(missing_ok=True)
    # SQLite's own copy is consistent even while the app is writing.
    with closing(sqlite3.connect(db.path())) as source, closing(sqlite3.connect(part)) as copy:
        source.backup(copy)
        if copy.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise sqlite3.DatabaseError("the copy is damaged")
    os.replace(part, target)
    for old in existing()[KEEP:]:
        old.unlink()
    return True


def safely():
    try:
        run_if_due()
    except (OSError, sqlite3.Error) as exc:
        log.error("Automatic backup failed: %s", exc)


def start():
    """Back up now if due, then look again every hour. Returns a function that stops it."""
    stop = threading.Event()
    safely()

    def loop():
        while not stop.wait(3600):
            safely()
    threading.Thread(target=loop, daemon=True).start()
    return stop.set
