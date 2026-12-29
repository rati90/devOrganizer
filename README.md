# devorganizer

Links, docs, tasks and notes, grouped by project. Runs on your computer only.

```sh
docker compose up -d --build    # start: http://localhost:4321
docker compose down             # stop; your data stays in db/data/
```

Changes in the code need no command: reload the page, and after a Python change the app first restarts itself (a second or two). Only new libraries (`backend/requirements.txt`), the `Dockerfile` or `compose.yaml` need the first command again; after changing only `db/schema.sql`, run `docker compose restart`. If the app does not come back after a change, `docker compose logs` shows the mistake. `docker compose logs -f` shows every request as it happens. It starts again by itself whenever Docker starts. Without Docker (stop the container first):

```sh
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt   # once
.venv/bin/python backend/main.py
```

```
backend/    FastAPI: API, link guessing, backup, tests
frontend/   the page: HTML, CSS, JavaScript (no build step)
            app.js pages and addresses, rows.js one link, items.js where a link leads,
            nav.js side panel, forms.js dialogs, search.js ⌘K, tools.js the Tools tab
db/         schema.sql, and data/ with your database
```

| Key | Action |
|---|---|
| `⌘K` or `/` | Search. `↵` opens, `⌘↵` copies the address, `⌥↵` edits |
| `N` | Add a link |
| `⌘B` | Minimize or expand the projects panel |

- Data is in `db/data/devorganizer.db` (SQLite). `db/data/` is ignored by git because it describes internal systems.
- A copy of the database is made every day in `db/data/backups/`, and the newest 14 are kept. To go back to one: `docker compose down`, copy it over `db/data/devorganizer.db`, `docker compose up -d`. They are on the same disk, so also keep a copy elsewhere.
- Project page → Code: a folder on this Mac (opens in PyCharm through its `pycharm://` link) and its Git repository.
- Add code → Choose folder looks in the folders listed in `compose.yaml` (`CODE_DIRS` and a read-only mount for each; change both, then `docker compose up -d`). It reads folder names and the Git address only.
- Project page → Progress: a status and a checklist. The template for new projects is changed in Edit steps.
- Tools: JSON formatter and compare, Excel (.xlsx) and CSV to JSON, SQL formatter, JWT decoder, HTML reader (code with colors next to the page; scripts never run), time converter, passwords. They run in the browser and send nothing.
- Left panel: drag a project to reorder it, move it to another group or put it in Favorites (or press its star).
- Archive: a project page → Archive, or drag the project onto Archive in the left panel. It leaves the board and the panel, nothing is deleted, search still finds it, and Restore brings it back.
- Archive one link: its ⋯ menu → Archive, drag it onto Archive, or All links → Select for several. It stays in its project under "Archived links", and is also listed on the Archive page.
- All links → Select: change the environment, project or tags of several links at once.
- Back up from Tools → Download backup. Restore into an empty database with `cd backend && ../.venv/bin/python -m app.backup <file>`.
- Links in a card: drag one up or down, or into another card (or use ⋯ → Move up / Move down). New links are added at the end.
- All links → Organize: drag panels to reorder them or move them to another group. The order is saved.
- SQL queries belong to a project. Write `{{external_id}}` where the value changes; the app asks for it and copies the finished query. It never connects to a database.
- Libraries, all with exact versions: Python in `backend/requirements.txt` (tests: `requirements-dev.txt`), JavaScript in `frontend/package.json`. The page uses the copy in `frontend/vendor/`, so running the app needs no npm. To update sql-formatter: `cd frontend && npm install --ignore-scripts --save-exact sql-formatter@latest && npm run libraries`.
- Tools → Import and backup → Save to devorganizer: drag it to the bookmarks bar, then click it on any page to save that page. Its small window closes by itself.
- Notes are Markdown pages inside a project. A click opens one above the project, ⌘-click in a new tab. They hold: headings, lists, `- [ ]` checklists, tables and code blocks.
- Links of type "API request" open in a page where you change values and send them. GET only; redirects are not followed.
- Tokens for those requests go in `db/data/secrets.env`, one `CMS_TOKEN=value` per line. In a header write `Bearer ${CMS_TOKEN}`. They are not in backups.
- Logos are fetched from the project's own website when you add a project or a link to it. Change one in Edit project → Logo. Stored in the database.
- Telegram channels: add a chat as `@name` or a `t.me` link.
- Type and environment are guessed from the address alone (`backend/app/links.py`); nothing is contacted until you press Send on an API request or a project without a logo gets a link (its website is asked for one).
- Tokens and passwords found in an address are removed before saving.
- There is no login. Add one before running it anywhere but localhost.

Tests: `.venv/bin/pip install -r backend/requirements-dev.txt && .venv/bin/python -m pytest backend` and `node --test frontend/tests/*.js`
