"""List code folders so one can be chosen in the app.

Only folder names and a repository's Git address are ever returned, only inside
CODE_DIRS, which compose.yaml mounts read-only at the same paths as on the computer.
"""
import os
import re
from pathlib import Path

from . import links

HIDDEN = {"node_modules", "__pycache__", "venv", "env", "dist", "build", "target"}


def roots():
    found = [Path(p) for p in os.environ.get("CODE_DIRS", "").split(":") if p.startswith("/")]
    return [p for p in found if p.is_dir()]


def inside(path):
    """The real path if it is one of the shared folders or in one, else None."""
    real = Path(os.path.realpath(path))
    return real if any(real.is_relative_to(os.path.realpath(r)) for r in roots()) else None


def git_remote(path):
    try:
        text = (path / ".git" / "config").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    found = {}
    for name, body in re.findall(r'^\s*\[remote "([^"]+)"\]\s*$(.*?)(?=^\s*\[|\Z)', text, re.M | re.S):
        url = re.search(r"^\s*url\s*=\s*(\S.*?)\s*$", body, re.M)
        if url:
            found[name] = links.clean_url(url[1].strip('"'))[0]
    return found.get("origin") or next(iter(found.values()), "")


def repository(folder, children):
    """The repository a folder belongs to: itself, one it sits in, or the only one directly inside it.

    → {"remote": its address, "where": "" or the name of that other folder, "several": names when it cannot be told}
    """
    if (folder / ".git").exists():
        return {"remote": git_remote(folder), "where": "", "several": [], "found": True}
    for parent in folder.parents:
        if not inside(parent):
            break
        if (parent / ".git").exists():
            return {"remote": git_remote(parent), "where": parent.name, "several": [], "found": True}
    own = [c for c in children if c["git"]]
    if len(own) == 1:
        return {"remote": git_remote(Path(own[0]["path"])), "where": own[0]["name"], "several": [], "found": True}
    return {"remote": "", "where": "", "several": [c["name"] for c in own], "found": False}


def entry(path, name=None):
    return {"name": name or path.name, "path": str(path), "git": (path / ".git").exists()}


def listing(path):
    """What to show for a folder; no path means the shared folders themselves."""
    if not path:
        return {"path": "", "parent": None, "repo": None, "folders": [entry(r) for r in roots()]}
    folder = inside(path)
    if not folder or not folder.is_dir():
        return None
    found = []
    try:
        for child in folder.iterdir():
            if not child.name.startswith(".") and child.name not in HIDDEN and child.is_dir() and inside(child):
                found.append(entry(child))
    except OSError:
        pass  # not readable: shown as empty
    up = inside(folder.parent)
    found.sort(key=lambda f: f["name"].casefold())
    return {"path": str(folder), "parent": str(up) if up else "", "repo": repository(folder, found), "folders": found}
