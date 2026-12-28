"""Restore a backup into an empty database:  python -m app.backup <file>   (from backend/)"""
import base64
import json
import sys

from . import db

ITEM_FIELDS = ["title", "url", "type", "env", "tags", "note", "path", "pinned", "archived"]


def dump():
    with db.connect() as con:
        def items(where, args=()):
            return [{**{f: r[f] for f in ITEM_FIELDS}, "headers": json.loads(r["headers"])}
                    for r in con.execute(f"SELECT * FROM items WHERE {where} {db.ITEM_ORDER}", args)]
        pictures = {r["project_id"]: r for r in con.execute("SELECT * FROM logos")}

        def logo(project_id):
            r = pictures.get(project_id)
            return r and {"mime": r["mime"], "data": base64.b64encode(r["data"]).decode(), "source": r["source"]}
        projects = [
            {"name": p["name"], "area": p["area"], "description": p["description"],
             "status": p["status"], "checklist": json.loads(p["checklist"]), "favorite": p["favorite"], "archived": bool(p["archived"]), "logo": logo(p["id"]),
             "items": items("project_id = ?", [p["id"]]),
             "queries": [dict(r) for r in con.execute("SELECT title, body FROM queries WHERE project_id = ? ORDER BY id", [p["id"]])],
             "pages": [dict(r) for r in con.execute(
                 "SELECT title, body, updated_at FROM pages WHERE project_id = ? ORDER BY id", [p["id"]])]}
            for p in con.execute(f"SELECT * FROM projects {db.PROJECT_ORDER}").fetchall()]
        from .main import get_template
        return {"template": get_template(con), "projects": projects, "inbox": items("project_id IS NULL")}


def restore(data):
    from .main import ItemIn, ProjectIn, insert, project_columns, set_template, to_columns
    db.init()
    with db.connect() as con:
        if con.execute("SELECT (SELECT count(*) FROM items) + (SELECT count(*) FROM projects)").fetchone()[0]:
            raise SystemExit("The database is not empty. Move db/data/devorganizer.db away first.")

        def add(items, project_id):
            for item in items:
                item = {**item, "tags": [t for t in item.get("tags", "").split(",") if t]}
                insert(con, "items", to_columns(ItemIn(**item, project_id=project_id).model_dump()))
        for project in data["projects"]:
            project_id = insert(con, "projects", {**project_columns(ProjectIn(**project).model_dump()), "favorite": project.get("favorite")})
            add(project["items"], project_id)
            if project.get("logo"):
                insert(con, "logos", {**project["logo"], "project_id": project_id, "data": base64.b64decode(project["logo"]["data"])})
            for query in project.get("queries", []):
                insert(con, "queries", {"project_id": project_id, **query})
            pages = list(project.get("pages", []))
            if project.get("notes"):  # backups made before notes had pages
                pages.append({"title": "Notes", "body": project["notes"]})
            for page in pages:
                insert(con, "pages", {"project_id": project_id, **page})
        add(data["inbox"], None)
        if "template" in data:
            set_template(con, data["template"])


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as f:
        restore(json.load(f))
    print("Restored.")
