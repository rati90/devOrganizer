import base64
import json
import sqlite3
import threading
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi.testclient import TestClient

from app import autobackup, backup, db, links, logos


PNG = b"\x89PNG\r\n\x1a\n" + b"x" * 20
SVG = b"<svg xmlns='http://www.w3.org/2000/svg'/>"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DEVORG_DB", str(tmp_path / "t.db"))
    from app.main import app
    with TestClient(app, base_url="http://localhost") as c:
        yield c


@pytest.mark.parametrize("url,type_,env", [
    ("https://id-admin.x.prod.srv.example.com/admin/", "service", "prod"),
    ("https://cms.x.stg.example.com/api/services?a=1", "api", "staging"),
    ("https://n8n-buy.example.com/home/workflows", "workflow", ""),
    ("https://acme.atlassian.net/browse/AB-123", "task", ""),
    ("https://acme.atlassian.net/wiki/spaces/x", "doc", ""),
    ("@acme_support", "chat", ""),
    ("t.me/+AbC123", "chat", ""),
    ("http://localhost:1337/admin", "service", "local"),
    ("https://product.dev/", "service", ""),
    ("https://reproduction.example.com/", "service", ""),
    ("postgresql://db.test.example.com:5432/app", "database", "test"),
])
def test_guess(url, type_, env):
    g = links.guess(url)
    assert (g["type"], g["env"]) == (type_, env)


def test_telegram():
    assert (links.guess("@acme_support")["url"], links.guess("@acme_support")["title"]) == ("https://t.me/acme_support", "@acme_support")
    assert links.guess("t.me/+AbC123")["title"] == links.guess("https://t.me/c/12345/6")["title"] == "Telegram chat"


def test_clean_url():
    assert links.clean_url("https://a.com/auth?client_id=x&response_type=code&state=1&nonce=2") == (
        "https://a.com/auth?client_id=x&response_type=code", ["state", "nonce"])
    assert links.clean_url("https://a.com/issues?state=open") == ("https://a.com/issues?state=open", [])
    assert links.clean_url("postgres://me:pw@db:5432/x") == ("postgres://me@db:5432/x", ["password"])
    assert links.clean_url("https://a.com/?f[x][$eq]=1&p=*")[0] == "https://a.com/?f[x][$eq]=1&p=*"
    assert links.clean_url("http://[bad")[0] == "http://[bad"


def test_items_and_projects(client):
    p = client.post("/api/projects", json={"name": "Acme"}).json()
    assert client.post("/api/projects", json={"name": "acme"}).status_code == 409
    item = client.post("/api/items", json={"url": "https://a.com/?token=s3", "project_id": p["id"], "tags": ["x", " x", "#y"]}).json()
    assert (item["url"], item["title"], item["tags"]) == ("https://a.com/", "a.com", ["x", "y"])
    assert client.patch(f"/api/items/{item['id']}", json={"pinned": True}).json()["project_id"] == p["id"]
    assert client.post("/api/guess", json={"url": "https://a.com/other"}).json()["project_id"] == p["id"]
    client.post(f"/api/items/{item['id']}/open")
    client.delete(f"/api/projects/{p['id']}")
    state = client.get("/api/state").json()
    assert state["projects"] == []
    assert state["items"][0]["project_id"] is None and state["items"][0]["open_count"] == 1
    assert client.patch("/api/items/999", json={"note": "x"}).status_code == 404


def test_import_bookmark_file(client):
    html = """<DL><p><DT><H3>Bookmarks bar</H3><DL><p>
      <DT><A HREF="https://root.com/">Root</A>
      <DT><H3>Supplier</H3><DL><p><DT><A HREF="https://docs.s.com/?a=1&amp;b=2">Docs &amp; API</A></DL><p>
      <DT><A HREF="https://after.com/">After</A><DT><A HREF="javascript:alert(1)">Bad</A>
      </DL><p></DL>"""
    assert client.post("/api/import", json={"text": html}).json() == {"added": 3, "skipped": 0}
    assert client.post("/api/import", json={"text": html}).json() == {"added": 0, "skipped": 3}
    state = client.get("/api/state").json()
    assert [p["name"] for p in state["projects"]] == ["Supplier"]
    by_title = {i["title"]: i for i in state["items"]}
    assert by_title["Docs & API"]["url"] == "https://docs.s.com/?a=1&b=2"
    assert by_title["Docs & API"]["project_id"] and by_title["After"]["project_id"] is None


def test_other_sites_are_refused(client):
    assert client.post("/api/projects", json={"name": "x"}, headers={"Origin": "https://evil.com"}).status_code == 403
    assert client.get("/api/state", headers={"Host": "evil.com"}).status_code == 400


def test_backup_round_trip(client, tmp_path, monkeypatch):
    p = client.post("/api/projects", json={"name": "Acme", "status": "testing", "checklist": [{"title": "Док", "done": True}]}).json()
    client.put("/api/template", json={"steps": ["One", "Два"]})
    client.post("/api/pages", json={"project_id": p["id"], "title": "Auth", "body": "# hi"})
    client.put(f"/api/projects/{p['id']}/logo", json={"data": base64.b64encode(PNG).decode()})
    client.post("/api/items", json={"url": "https://a.com", "project_id": p["id"], "tags": ["x", "y"], "pinned": True})
    client.post("/api/items", json={"url": "https://b.com"})
    saved = client.get("/api/export").json()
    monkeypatch.setenv("DEVORG_DB", str(tmp_path / "other.db"))
    backup.restore(json.loads(json.dumps(saved)))
    assert backup.dump() == saved


def test_pages(client):
    p = client.post("/api/projects", json={"name": "Acme"}).json()
    page = client.post("/api/pages", json={"project_id": p["id"], "title": "Auth"}).json()
    assert client.patch(f"/api/pages/{page['id']}", json={"body": "- [ ] x"}).json()["title"] == "Auth"
    assert client.get("/api/state").json()["pages"][0]["body"] == "- [ ] x"
    assert client.post("/api/pages", json={"project_id": 99, "title": "x"}).status_code == 409
    client.delete(f"/api/projects/{p['id']}")
    assert client.get("/api/state").json()["pages"] == []


def test_old_database_is_migrated(tmp_path, monkeypatch):
    path = tmp_path / "old.db"
    monkeypatch.setenv("DEVORG_DB", str(path))
    con = sqlite3.connect(path)
    con.executescript("""
        CREATE TABLE projects (id INTEGER PRIMARY KEY, name TEXT, area TEXT, description TEXT, notes TEXT NOT NULL DEFAULT '');
        CREATE TABLE items (id INTEGER PRIMARY KEY, project_id INTEGER, title TEXT);
        INSERT INTO projects VALUES (1, 'A', '', '', 'keep me'), (2, 'B', '', '', '');
        INSERT INTO items VALUES (1, 1, 'x');""")
    con.close()
    db.init()
    db.init()
    with db.connect() as con:
        assert [tuple(r) for r in con.execute("SELECT project_id, title, body FROM pages")] == [(1, "Notes", "keep me")]
        assert con.execute("SELECT headers FROM items").fetchone()[0] == "[]"
        assert "notes" not in con.execute("SELECT * FROM projects").fetchone().keys()


@pytest.fixture
def upstream():
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.server.seen.append((self.path, self.headers.get("Authorization"), self.headers.get("Host")))
            redirect = self.path.startswith("/login")
            body = b"x" * 2_100_000 if self.path == "/big" else b'{"id":12345678901234567890,"n":"\xd1\x8f"}'
            self.send_response(302 if redirect else 200)
            if redirect:
                self.send_header("Location", "https://other.example/")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            try:
                self.wfile.write(body)
            except OSError:
                pass

        def log_message(self, *_):
            pass
    server = HTTPServer(("127.0.0.1", 0), Handler)
    server.seen = []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()


def test_run_request(client, upstream, tmp_path, monkeypatch):
    secrets = tmp_path / "secrets.env"
    secrets.write_text("# comment\nCMS_TOKEN='s3cret'\n")
    monkeypatch.setenv("DEVORG_SECRETS", str(secrets))
    base = f"http://127.0.0.1:{upstream.server_port}"

    def run(path, *headers):
        return client.post("/api/run", json={"url": base + path, "headers": [{"name": n, "value": v} for n, v in headers]}).json()
    ok = run("/a?filters[id][$eq]=9", ("Authorization", "Bearer ${CMS_TOKEN}"))
    assert ok["status"] == 200 and ok["json"] and "12345678901234567890" in ok["body"] and "я" in ok["body"]
    assert upstream.seen[-1][1] == "Bearer s3cret"
    assert client.get("/api/secrets").json() == ["CMS_TOKEN"]
    assert "NOPE is not in" in run("/a", ("Authorization", "${NOPE}"))["error"]
    login = run("/login")
    assert (login["status"], login["location"]) == (302, "https://other.example/")
    assert run("/big")["truncated"]
    assert "http" in client.post("/api/run", json={"url": "file:///etc/passwd"}).json()["error"]
    assert "connect" in client.post("/api/run", json={"url": "http://127.0.0.1:1/"}).json()["error"]
    monkeypatch.setenv("LOCALHOST_ALIAS", "127.0.0.1")
    assert run("/a")["status"] == 200 and upstream.seen[-1][2] == base[7:]


def test_plain_secrets_are_not_saved(client):
    def save(value):
        return client.post("/api/items", json={"url": "https://a.com", "type": "api", "headers": [{"name": "Authorization", "value": value}]})
    assert save("Bearer abc").status_code == 422
    assert save("Bearer ${T}").json()["headers"] == [{"name": "Authorization", "value": "Bearer ${T}"}]


def test_layout(client):
    a, b, c = (client.post("/api/projects", json={"name": n, "area": "X"}).json()["id"] for n in "abc")
    layout = [{"id": c, "area": "Y"}, {"id": a, "area": "X"}, {"id": b, "area": "X"}]
    assert client.put("/api/layout", json={"projects": layout}).status_code == 204
    new = client.post("/api/projects", json={"name": "d"}).json()["id"]
    projects = client.get("/api/state").json()["projects"]
    assert [p["id"] for p in projects] == [c, a, b, new] and projects[0]["area"] == "Y"
    assert [p["name"] for p in client.get("/api/export").json()["projects"]] == ["c", "a", "b", "d"]

    def favorites():
        return {p["id"]: p["favorite"] for p in client.get("/api/state").json()["projects"] if p["favorite"] is not None}
    client.put("/api/layout", json={"projects": [{"id": a, "area": "X", "favorite": 0}]})
    client.put("/api/layout", json={"projects": [{"id": a, "area": "X"}]})
    assert favorites() == {a: 0}
    client.put("/api/layout", json={"projects": [{"id": a, "area": "X", "favorite": None}]})
    assert favorites() == {}


@pytest.fixture
def website():
    pages = {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            found = pages.get(self.path)
            redirect = isinstance(found, str)
            self.send_response(302 if redirect else 200 if found else 404)
            if redirect:
                self.send_header("Location", found)
            self.end_headers()
            if found and not redirect:
                self.wfile.write(found)

        def log_message(self, *_):
            pass
    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield pages, server.server_port
    server.shutdown()


def test_find_logo(client, website):
    pages, port = website
    site = f"http://127.0.0.1:{port}/"
    p = client.post("/api/projects", json={"name": "Acme"}).json()["id"]

    def find():
        return client.post(f"/api/projects/{p}/logo/find", json={"site": site})
    assert find().status_code == 404
    pages["/"] = b"<html>app</html>"
    pages["/favicon.ico"] = b"<html>app</html>"
    assert find().status_code == 404  # a page served in place of the icon
    pages["/"] = "/home"
    pages["/home"] = b'<link rel="icon" sizes="32x32" href="s.png"><link rel="shortcut icon" href="/logo.svg">'
    pages["/logo.svg"] = SVG
    assert find().json()["source"].endswith("/logo.svg")
    res = client.get(f"/api/projects/{p}/logo")
    assert res.content == SVG and res.headers["content-type"] == "image/svg+xml" and "sandbox" in res.headers["content-security-policy"]
    first = client.get("/api/state").json()["logos"][str(p)]
    pages["/home"] = f'<link rel="icon" sizes="256x256" href="http://localhost:{port}/s.png"><link rel="icon" href="/ok.png">'.encode()
    pages["/s.png"] = pages["/ok.png"] = PNG
    assert find().json()["source"] == site + "ok.png"  # not led to another private host
    assert client.get("/api/state").json()["logos"][str(p)] != first
    pages["/home"] = b'<link rel="icon" href="/ok.png?token=abc">'
    pages["/ok.png?token=abc"] = PNG
    assert find().json()["source"] == site + "ok.png"
    pages["/"] = pages["/favicon.ico"] = "https://corp.cloudflareaccess.com/login"
    assert find().status_code == 404
    client.delete(f"/api/projects/{p}/logo")
    assert client.get("/api/state").json()["logos"] == {}
    assert client.get(f"/api/projects/{p}/logo").status_code == 404
    again = client.post(f"/api/projects/{p}/logo/find", json={"site": site, "auto": True})
    assert again.json() == {"source": None} and client.get("/api/state").json()["logos"] == {}
    bad = client.put(f"/api/projects/{p}/logo", json={"data": base64.b64encode(b"<html>").decode()})
    assert bad.status_code == 422
    assert client.post(f"/api/projects/{p}/logo/find", json={}).status_code == 422


def test_logo_sites():
    items = [("https://docs.acme.io/x", "doc"), ("https://b2b.acme.io/login", "service"), ("https://x.atlassian.net/browse/A-1", "task"),
             ("http://192.168.1.2:80/", "service"), ("http://localhost:1/", "service"), ("db:5432", "database")]
    assert logos.sites([{"url": u, "type": t} for u, t in items]) == ["https://acme.io/", "https://b2b.acme.io/", "https://docs.acme.io/"]
    assert logos.sites([{"url": "https://n8n.corp.com/", "type": "workflow"}], ["https://cms.corp.com/admin"]) == ["https://n8n.corp.com/"]


def test_bulk_edit(client):
    ids = [client.post("/api/items", json={"url": f"https://a{n}.com", "tags": ["x"]}).json()["id"] for n in range(3)]
    assert client.patch("/api/items", json=[{"id": i, "env": "prod"} for i in ids[:2]]).status_code == 204
    items = client.get("/api/state").json()["items"]
    assert [i["env"] for i in items] == ["prod", "prod", ""] and items[0]["tags"] == ["x"] and items[0]["title"] == "a0.com"
    assert client.patch("/api/items", json=[{"id": ids[2], "env": "test"}, {"id": 999, "env": "test"}]).status_code == 404
    assert client.get("/api/state").json()["items"][2]["env"] == ""


def test_daily_backup(client, tmp_path):
    assert client.get("/api/backups").json()["count"] == 0  # there was no database yet at start
    client.post("/api/items", json={"url": "https://a.com"})
    folder = tmp_path / "backups"
    first = date(2026, 1, 1)
    assert autobackup.run_if_due(first) and not autobackup.run_if_due(first)
    (folder / "mine.db").write_text("keep")
    for n in range(1, 16):
        autobackup.run_if_due(first + timedelta(days=n))
    names = sorted(f.name for f in folder.iterdir())
    assert len(names) == 15 and "mine.db" in names and names[0] == "devorganizer-2026-01-03.db"
    assert client.get("/api/backups").json() == {"count": 14, "newest": "2026-01-16", "keep": 14}
    copy = sqlite3.connect(folder / names[0])
    assert copy.execute("SELECT url FROM items").fetchall() == [("https://a.com",)]
    copy.close()


def test_progress(client):
    assert len(client.get("/api/state").json()["template"]) == 7
    p = client.post("/api/projects", json={"name": "Acme"}).json()
    assert (p["status"], p["checklist"]) == ("", [])
    steps = [{"title": "Docs", "done": True}, {"title": "Launch", "done": False}]
    p = client.patch(f"/api/projects/{p['id']}", json={"status": "progress", "checklist": steps}).json()
    assert (p["status"], p["checklist"], p["name"]) == ("progress", steps, "Acme")
    assert client.patch(f"/api/projects/{p['id']}", json={"name": "B"}).json()["checklist"] == steps
    assert client.patch(f"/api/projects/{p['id']}", json={"status": "nope"}).status_code == 422
    client.put("/api/template", json={"steps": ["A"]})
    assert client.get("/api/state").json()["template"] == ["A"]


@pytest.mark.parametrize("url,title", [
    ("git@gitlab.corp.com:shop/api-core.git", "api-core"), ("ssh://git@gitlab.corp.com:2222/shop/api-core.git", "api-core"),
    ("https://gitlab.corp.com/shop/api-core.git", "api-core")])
def test_git_remotes(url, title):
    g = links.guess(url)
    assert (g["url"], g["type"], g["title"], g["removed"]) == (url, "repo", title, [])
    assert links.host_of(url) == "gitlab.corp.com"


def test_git_token_is_removed():
    for login in ("oauth2:glpat-x", "ghp_x"):
        assert links.clean_url(f"https://{login}@github.com/a/b.git") == ("https://github.com/a/b.git", ["login"])
    assert links.guess("db.corp.com:5432")["type"] == "service"


def test_code_folder(client):
    made = client.post("/api/items", json={"url": "/Users/me/My Code/api", "path": "/Users/me/My Code/api", "type": "repo", "title": "api"}).json()
    assert made["path"] == made["url"] == "/Users/me/My Code/api"
    assert client.patch(f"/api/items/{made['id']}", json={"path": "code/api"}).status_code == 422
    assert client.patch(f"/api/items/{made['id']}", json={"note": "x"}).json()["path"] == made["path"]
    assert client.get("/api/export").json()["inbox"][0]["path"] == made["path"]


def test_folders(client, tmp_path, monkeypatch):
    code, private = tmp_path / "My Code", tmp_path / "private"
    for d in (code / "api" / ".git", code / "Web", code / ".idea", code / "node_modules", private / "x"):
        d.mkdir(parents=True)
    (code / "api" / ".git" / "config").write_text('[core]\n\tbare = false\n[remote "up"]\n\turl = no\n[remote "origin"]\n\turl = https://u:tok@git.corp.com/a/api.git\n\tfetch = +x\n[branch "m"]\n')
    (code / "escape").symlink_to(private)
    monkeypatch.setenv("CODE_DIRS", f"{code}:{tmp_path / 'missing'}")

    def get(path=""):
        return client.get("/api/folders", params={"path": str(path)})
    assert [f["name"] for f in get().json()["folders"]] == ["My Code"]
    top = get(code).json()
    assert [(f["name"], f["git"]) for f in top["folders"]] == [("api", True), ("Web", False)] and top["parent"] == ""
    api = get(code / "api").json()
    assert api["repo"]["remote"] == "https://git.corp.com/a/api.git" and api["parent"] == str(code)
    for outside in (private, code / "..", code / "escape", "/", "/etc", tmp_path / "My Code2"):
        assert get(outside).status_code == 404
    monkeypatch.delenv("CODE_DIRS")
    assert get().json()["folders"] == [] and get(code).status_code == 404


def test_item_order(client):
    p, q = (client.post("/api/projects", json={"name": n}).json()["id"] for n in "pq")

    def add(title, project):
        return client.post("/api/items", json={"title": title, "url": f"https://{title}.com", "project_id": project}).json()["id"]

    def order(project):
        return [i["title"] for i in client.get("/api/state").json()["items"] if i["project_id"] == project]
    a, b, c, x = add("a", p), add("b", p), add("c", p), add("x", q)
    assert client.put("/api/items/order", json={"project_id": p, "ids": [c, x, a, b]}).status_code == 204
    add("new", p)
    assert order(p) == ["c", "x", "a", "b", "new"] and order(q) == []
    # In another project a link starts at the end, whatever its place was before.
    y = add("y", q)
    client.put("/api/items/order", json={"project_id": q, "ids": [y]})
    client.patch(f"/api/items/{c}", json={"project_id": q})
    client.patch(f"/api/items/{a}", json={"project_id": p, "title": "a2"})
    assert order(q) == ["y", "c"] and order(p) == ["x", "a2", "b", "new"]
    assert [i["title"] for i in client.get("/api/export").json()["projects"][0]["items"]] == ["x", "a2", "b", "new"]


def test_queries(client):
    p = client.post("/api/projects", json={"name": "p"}).json()["id"]
    q = client.post("/api/queries", json={"project_id": p, "title": "Order", "body": "SELECT '{{id}}'"}).json()
    assert client.patch(f"/api/queries/{q['id']}", json={"title": "Order 2"}).json() == {**q, "title": "Order 2"}
    assert client.get("/api/state").json()["queries"] == [{**q, "title": "Order 2"}]
    assert client.get("/api/export").json()["projects"][0]["queries"] == [{"title": "Order 2", "body": "SELECT '{{id}}'"}]
    assert client.patch(f"/api/queries/{q['id']}", json={"body": ""}).status_code == 422
    assert client.post("/api/queries", json={"project_id": 99, "title": "x", "body": "x"}).status_code == 409
    other = client.post("/api/queries", json={"project_id": p, "title": "b", "body": "b"}).json()["id"]
    assert client.delete(f"/api/queries/{other}").status_code == 204
    client.delete(f"/api/projects/{p}")
    assert client.get("/api/state").json()["queries"] == []


def test_repository_near_a_folder(client, tmp_path, monkeypatch):
    def repo(path, config):
        (tmp_path / path / ".git").mkdir(parents=True)
        (tmp_path / path / ".git" / "config").write_text(config)
    address = '[remote "{}"]\n\turl = git@h.com:a/{}.git\n'
    repo("outer/inner", address.format("origin", "inner"))
    repo("main", address.format("upstream", "main"))
    (tmp_path / "main" / "src" / "app").mkdir(parents=True)
    repo("two/a", address.format("origin", "a"))
    repo("two/b", address.format("origin", "b"))
    repo("local", "[core]\n\tbare = false\n")
    (tmp_path / "plain").mkdir()
    monkeypatch.setenv("CODE_DIRS", str(tmp_path))

    def look(path):
        r = client.get("/api/folders", params={"path": str(tmp_path / path)}).json()["repo"]
        return r["remote"], r["where"], r["several"], r["found"]
    assert look("outer") == ("git@h.com:a/inner.git", "inner", [], True)
    assert look("main") == ("git@h.com:a/main.git", "", [], True)
    assert look("main/src/app") == ("git@h.com:a/main.git", "main", [], True)
    assert look("two") == ("", "", ["a", "b"], False)
    assert look("local") == ("", "", [], True)
    assert look("plain") == ("", "", [], False)


def test_archive(client):
    p = client.post("/api/projects", json={"name": "old"}).json()
    client.post("/api/items", json={"url": "https://a.com", "project_id": p["id"]})
    assert p["archived"] is False
    assert client.patch(f"/api/projects/{p['id']}", json={"archived": True}).json()["archived"] is True
    state = client.get("/api/state").json()
    assert state["projects"][0]["archived"] is True and len(state["items"]) == 1
    assert client.get("/api/export").json()["projects"][0]["archived"] is True
    client.patch(f"/api/projects/{p['id']}", json={"name": "older"})
    assert client.get("/api/state").json()["projects"][0]["archived"] is True


def test_archive_links(client):
    p = client.post("/api/projects", json={"name": "p"}).json()["id"]
    a, b = (client.post("/api/items", json={"url": f"https://{n}.com", "project_id": p}).json() for n in "ab")
    assert a["archived"] is False
    assert client.patch("/api/items", json=[{"id": a["id"], "archived": True}]).status_code == 204
    client.patch(f"/api/items/{a['id']}", json={"title": "A"})
    client.put("/api/items/order", json={"project_id": p, "ids": [b["id"], a["id"]]})
    assert [(i["id"], i["archived"]) for i in client.get("/api/state").json()["items"]] == [(b["id"], False), (a["id"], True)]
    assert [bool(i["archived"]) for i in client.get("/api/export").json()["projects"][0]["items"]] == [False, True]
