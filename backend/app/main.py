import base64
import binascii
import json
import logging
import zlib
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

import sqlite3

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import autobackup, db, folders, links, logos, runner

FRONTEND = Path(__file__).resolve().parents[2] / "frontend"

# Docker asks every 30 seconds if the app is well (see Dockerfile). Only a bad answer is worth a line in the log.
# args: client, method, path, HTTP version, status
logging.getLogger("uvicorn.access").addFilter(lambda r: r.args[2] != "/api/state?healthcheck" or r.args[4] != 200)


@asynccontextmanager
async def lifespan(_):
    stop = autobackup.start()  # before init, so an update that changes the tables is covered too
    db.init()
    yield
    stop()


app = FastAPI(title="devorganizer", lifespan=lifespan)


# There is no login, so other websites open in the same browser must not be able
# to reach this API: writes must come from our own page, and the Host check
# below stops DNS rebinding.
@app.middleware("http")
async def same_origin_writes(request: Request, call_next):
    origin = request.headers.get("origin")
    if request.method not in {"GET", "HEAD"} and origin is not None:
        if urlsplit(origin).netloc != request.headers.get("host"):
            return JSONResponse({"detail": "Cross-site request refused"}, 403)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-cache"
    return response


app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1"])

ItemType = Literal["service", "api", "database", "server", "workflow", "repo", "doc", "design", "task", "chat"]
Env = Literal["", "prod", "staging", "test", "local"]


Status = Literal["", "planned", "progress", "testing", "live", "paused"]


class Step(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    done: bool = False


class TemplateIn(BaseModel):
    steps: list[Annotated[str, Field(min_length=1, max_length=200)]]


class ProjectIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    area: str = ""
    description: str = ""
    status: Status = ""
    checklist: list[Step] = []
    archived: bool = False


class ProjectPatch(BaseModel):
    name: str = Field(default="", min_length=1, max_length=120)
    area: str = ""
    description: str = ""
    status: Status = ""
    checklist: list[Step] = []
    archived: bool = False


class Header(BaseModel):
    name: str = Field(pattern=r"^[A-Za-z0-9!#$%&'*+.^_`|~-]+$")
    value: str = Field(default="", pattern=r"^[^\r\n]*$")


class PageIn(BaseModel):
    project_id: int
    title: str = Field(min_length=1, max_length=200)
    body: str = ""


class PagePatch(BaseModel):
    title: str = Field(default="", min_length=1, max_length=200)
    body: str = ""


class RunIn(BaseModel):
    url: str
    headers: list[Header] = []


class FindLogoIn(BaseModel):
    site: str = ""
    auto: bool = False  # after adding a link: only if the project never had a logo


class LogoIn(BaseModel):
    data: str = Field(max_length=700_000)  # base64


class Place(BaseModel):
    id: int
    area: str
    favorite: int | None = None


class LayoutIn(BaseModel):
    projects: list[Place]


class ItemIn(BaseModel):
    project_id: int | None = None
    title: str = ""
    url: str = Field(min_length=1)
    type: ItemType = "service"
    env: Env = ""
    tags: list[str] = []
    note: str = ""
    path: str = Field(default="", pattern=r"^(/[^\x00-\x1f]*)?$")
    headers: list[Header] = []
    pinned: bool = False
    archived: bool = False


class ItemPatch(BaseModel):
    project_id: int | None = None
    title: str = Field(default="", min_length=1)
    url: str = Field(default="", min_length=1)
    type: ItemType = "service"
    env: Env = ""
    tags: list[str] = []
    note: str = ""
    path: str = Field(default="", pattern=r"^(/[^\x00-\x1f]*)?$")
    headers: list[Header] = []
    pinned: bool = False
    archived: bool = False


class ItemChange(ItemPatch):
    id: int


class UrlIn(BaseModel):
    url: str


class ImportIn(BaseModel):
    text: str
    project_id: int | None = None


DEFAULT_TEMPLATE = ["Documentation received", "Test access received", "API connected", "Webhook set up",
                    "Test payment passed", "Production keys received", "Launched"]


def get_template(con):
    row = con.execute("SELECT value FROM settings WHERE key = 'checklist'").fetchone()
    return json.loads(row["value"]) if row else DEFAULT_TEMPLATE


def set_template(con, steps):
    con.execute("INSERT OR REPLACE INTO settings VALUES ('checklist', ?)", [json.dumps(steps, ensure_ascii=False)])


def project_out(row):
    return {**dict(row), "checklist": json.loads(row["checklist"]), "archived": bool(row["archived"])}


def project_columns(data):
    if "checklist" in data:
        data["checklist"] = json.dumps(data["checklist"], ensure_ascii=False)
    return data


def item_out(row):
    item = dict(row)
    item["tags"] = [t for t in item["tags"].split(",") if t]
    item["headers"] = json.loads(item["headers"])
    item["pinned"] = bool(item["pinned"])
    item["archived"] = bool(item["archived"])
    return item


def to_columns(data):
    if "tags" in data:
        clean = [t.strip().lstrip("#").replace(",", " ") for t in data["tags"]]
        data["tags"] = ",".join(dict.fromkeys(t for t in clean if t))
    if "headers" in data:
        for header in data["headers"]:
            if runner.holds_plain_secret(header):
                raise HTTPException(422, f"Not saved: put the {header['name']} value in db/data/secrets.env and write ${{NAME}} here")
        data["headers"] = json.dumps(data["headers"], ensure_ascii=False)
    if "url" in data:
        data["url"] = links.clean_url(data["url"])[0]
    return data


def insert(con, table, data):
    cols = ", ".join(data)
    marks = ", ".join("?" * len(data))
    return con.execute(f"INSERT INTO {table} ({cols}) VALUES ({marks})", list(data.values())).lastrowid


def update(con, table, row_id, data):
    if table == "items" and "project_id" in data:  # its place belonged to the project it leaves
        con.execute("UPDATE items SET position = NULL WHERE id = ? AND project_id IS NOT ?", [row_id, data["project_id"]])
    if data:
        sets = ", ".join(f"{c} = ?" for c in data)
        con.execute(f"UPDATE {table} SET {sets} WHERE id = ?", [*data.values(), row_id])
    row = con.execute(f"SELECT * FROM {table} WHERE id = ?", [row_id]).fetchone()
    if not row:
        raise HTTPException(404, "Not found")
    return row


@app.exception_handler(sqlite3.IntegrityError)
async def integrity(_, exc):
    text = "A project with that name already exists" if "UNIQUE" in str(exc) else "That project no longer exists"
    return JSONResponse({"detail": text}, 409)


@app.get("/api/state")
def state():
    with db.connect() as con:
        return {
            # "logo" changes with the picture, so browsers may cache each one.
            "logos": {r["project_id"]: zlib.crc32(r["data"]) for r in con.execute("SELECT project_id, data FROM logos WHERE mime <> ''")},
            "template": get_template(con),
            "projects": [project_out(r) for r in con.execute(f"SELECT * FROM projects {db.PROJECT_ORDER}")],
            "items": [item_out(r) for r in con.execute(f"SELECT * FROM items {db.ITEM_ORDER}")],
            "pages": [dict(r) for r in con.execute("SELECT * FROM pages ORDER BY id")],
            "queries": [dict(r) for r in con.execute("SELECT * FROM queries ORDER BY id")],
        }


@app.post("/api/projects")
def add_project(body: ProjectIn):
    with db.connect() as con:
        new_id = insert(con, "projects", project_columns(body.model_dump()))
        return project_out(update(con, "projects", new_id, {}))


@app.patch("/api/projects/{project_id}")
def edit_project(project_id: int, body: ProjectPatch):
    with db.connect() as con:
        return project_out(update(con, "projects", project_id, project_columns(body.model_dump(exclude_unset=True))))


def store_logo(project_id, mime, data, source):
    with db.connect() as con:
        con.execute("INSERT OR REPLACE INTO logos VALUES (?, ?, ?, ?)", [project_id, mime, data, source])


@app.post("/api/projects/{project_id}/logo/find")
def find_logo(project_id: int, body: FindLogoIn):
    if body.auto:
        with db.connect() as con:
            if con.execute("SELECT 1 FROM logos WHERE project_id = ?", [project_id]).fetchone():
                return {"source": None}
    site = body.site.strip()
    if site:
        addresses = [site if "://" in site else f"https://{site}"]
    else:
        with db.connect() as con:
            own = con.execute("SELECT url, type FROM items WHERE project_id = ? ORDER BY id", [project_id]).fetchall()
            others = con.execute("SELECT url FROM items WHERE project_id <> ?", [project_id])
            addresses = logos.sites(own, [r["url"] for r in others if "://" in r["url"]])
    if not addresses:
        raise HTTPException(422, "This project has no website link. Type the website address first")
    found = logos.find(addresses)
    if not found:
        raise HTTPException(404, "No logo found there. Try another address or upload a picture")
    store_logo(project_id, *found)
    return {"source": found[2]}


@app.put("/api/projects/{project_id}/logo", status_code=204)
def upload_logo(project_id: int, body: LogoIn):
    try:
        data = base64.b64decode(body.data, validate=True)
    except binascii.Error:
        raise HTTPException(422, "The picture could not be read")
    mime = logos.image_type(data)
    if not mime:
        raise HTTPException(422, "Use a PNG, JPEG, WebP, GIF, ICO or SVG picture")
    store_logo(project_id, mime, data, "")


@app.delete("/api/projects/{project_id}/logo", status_code=204)
def delete_logo(project_id: int):
    store_logo(project_id, "", b"", "")


@app.get("/api/projects/{project_id}/logo")
def get_logo(project_id: int):
    with db.connect() as con:
        row = con.execute("SELECT mime, data FROM logos WHERE project_id = ? AND mime <> ''", [project_id]).fetchone()
    if not row:
        raise HTTPException(404, "Not found")
    # An SVG from another site may hold scripts; opened by itself it must not run as our page.
    return Response(row["data"], media_type=row["mime"], headers={
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "X-Content-Type-Options": "nosniff"})


@app.put("/api/template", status_code=204)
def save_template(body: TemplateIn):
    with db.connect() as con:
        set_template(con, body.steps)


@app.put("/api/layout", status_code=204)
def save_layout(body: LayoutIn):
    """Every project in board order, with the group it now sits in."""
    with db.connect() as con:
        for n, place in enumerate(body.projects):
            # "favorite" is left alone when the sender does not mention it.
            data = {"position": n, **place.model_dump(exclude_unset=True, exclude={"id"})}
            con.execute(f"UPDATE projects SET {', '.join(f'{c} = ?' for c in data)} WHERE id = ?", [*data.values(), place.id])


@app.delete("/api/projects/{project_id}", status_code=204)
def delete_project(project_id: int):
    """The project's links are kept: they move to the inbox. Its pages are deleted."""
    with db.connect() as con:
        con.execute("DELETE FROM projects WHERE id = ?", [project_id])


@app.post("/api/items")
def add_item(body: ItemIn):
    data = to_columns(body.model_dump())
    data["title"] = data["title"].strip() or links.guess_title(data["url"])
    with db.connect() as con:
        return item_out(update(con, "items", insert(con, "items", data), {}))


@app.patch("/api/items", status_code=204)
def edit_items(body: list[ItemChange]):
    """Change several links; if one fails, none is changed."""
    with db.connect() as con:
        for change in body:
            update(con, "items", change.id, to_columns(change.model_dump(exclude_unset=True, exclude={"id"})))


class OrderIn(BaseModel):
    project_id: int | None
    ids: list[int]


@app.put("/api/items/order", status_code=204)
def order_items(body: OrderIn):
    """The links of a project (or the inbox) in their new order; links from elsewhere move in."""
    with db.connect() as con:
        for n, item_id in enumerate(body.ids):
            con.execute("UPDATE items SET project_id = ?, position = ? WHERE id = ?", [body.project_id, n, item_id])


@app.patch("/api/items/{item_id}")
def edit_item(item_id: int, body: ItemPatch):
    with db.connect() as con:
        return item_out(update(con, "items", item_id, to_columns(body.model_dump(exclude_unset=True))))


@app.delete("/api/items/{item_id}", status_code=204)
def delete_item(item_id: int):
    with db.connect() as con:
        con.execute("DELETE FROM items WHERE id = ?", [item_id])


@app.post("/api/items/{item_id}/open", status_code=204)
def opened(item_id: int):
    with db.connect() as con:
        con.execute("UPDATE items SET open_count = open_count + 1, last_opened = datetime('now') WHERE id = ?", [item_id])


class QueryIn(BaseModel):
    project_id: int
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(min_length=1)


class QueryPatch(BaseModel):
    title: str = Field(default="", min_length=1, max_length=200)
    body: str = Field(default="", min_length=1)


@app.post("/api/queries")
def add_query(body: QueryIn):
    with db.connect() as con:
        return dict(update(con, "queries", insert(con, "queries", body.model_dump()), {}))


@app.patch("/api/queries/{query_id}")
def edit_query(query_id: int, body: QueryPatch):
    with db.connect() as con:
        return dict(update(con, "queries", query_id, body.model_dump(exclude_unset=True)))


@app.delete("/api/queries/{query_id}", status_code=204)
def delete_query(query_id: int):
    with db.connect() as con:
        con.execute("DELETE FROM queries WHERE id = ?", [query_id])


@app.post("/api/pages")
def add_page(body: PageIn):
    with db.connect() as con:
        return dict(update(con, "pages", insert(con, "pages", body.model_dump()), {}))


@app.patch("/api/pages/{page_id}")
def edit_page(page_id: int, body: PagePatch):
    with db.connect() as con:
        con.execute("UPDATE pages SET updated_at = datetime('now') WHERE id = ?", [page_id])
        return dict(update(con, "pages", page_id, body.model_dump(exclude_unset=True)))


@app.delete("/api/pages/{page_id}", status_code=204)
def delete_page(page_id: int):
    with db.connect() as con:
        con.execute("DELETE FROM pages WHERE id = ?", [page_id])


@app.get("/api/folders")
def list_folders(path: str = ""):
    found = folders.listing(path)
    if found is None:
        raise HTTPException(404, "This folder is not shared with the app")
    return found


@app.get("/api/secrets")
def secret_names():
    """Names only: values never leave the server except inside a request."""
    return sorted(runner.load_secrets())


@app.post("/api/run")
def run_request(body: RunIn):
    try:
        return runner.run(body.url.strip(), [h.model_dump() for h in body.headers])
    except runner.RequestProblem as problem:
        return {"error": str(problem)}


@app.post("/api/guess")
def guess(body: UrlIn):
    result = links.guess(body.url)
    host = links.host_of(result["url"])
    with db.connect() as con:
        rows = con.execute("SELECT id, title, url, project_id FROM items").fetchall()
    result["existing"] = next(({"id": r["id"], "title": r["title"]} for r in rows if r["url"] == result["url"]), None)
    same_host = {r["project_id"] for r in rows if host and r["project_id"] and links.host_of(r["url"]) == host}
    result["project_id"] = same_host.pop() if len(same_host) == 1 else None
    return result


@app.post("/api/import")
def import_links(body: ImportIn):
    added = skipped = 0
    with db.connect() as con:
        seen = {r["url"] for r in con.execute("SELECT url FROM items")}
        projects = {r["name"].casefold(): r["id"] for r in con.execute("SELECT id, name FROM projects")}
        for found in links.parse_import(body.text):
            info = links.guess(found["url"])
            if info["url"] in seen:
                skipped += 1
                continue
            seen.add(info["url"])
            project_id, folder = body.project_id, found["folder"][:120]
            if folder:
                project_id = projects.get(folder.casefold())
                if project_id is None:
                    project_id = insert(con, "projects", {"name": folder, "area": "Imported"})
                    projects[folder.casefold()] = project_id
            insert(con, "items", {
                "project_id": project_id, "title": found["title"] or info["title"],
                "url": info["url"], "type": info["type"], "env": info["env"]})
            added += 1
    return {"added": added, "skipped": skipped}


@app.get("/api/backups")
def backups():
    files = autobackup.existing()
    return {"count": len(files), "newest": files[0].stem[-10:] if files else None, "keep": autobackup.KEEP}


@app.get("/api/export")
def export():
    from .backup import dump
    return JSONResponse(dump(), headers={"Content-Disposition": 'attachment; filename="devorganizer-backup.json"'})


@app.get("/")
def index():
    return FileResponse(FRONTEND / "index.html")


app.mount("/static", StaticFiles(directory=FRONTEND), name="static")
